"""Public evidence. Render a real DOM and follow first-party links it reveals."""

import asyncio
import ipaddress
import os
import re
import socket
from urllib.parse import urljoin, urlsplit

import httpx
import tldextract
from bs4 import BeautifulSoup
from playwright.async_api import async_playwright

suffix = tldextract.TLDExtract(
    cache_dir=None, suffix_list_urls=(), include_psl_private_domains=True
)
BLOCKED = re.compile(
    r"captcha|verify (that )?you are human|just a moment\.\.\.|access denied|checking your browser|sign in to continue",
    re.IGNORECASE,
)
LOGIN = re.compile(
    r"/(login|log-in|sign-?in|auth|oauth|captcha|account|challenge)(/|$)", re.IGNORECASE
)
TERMS = re.compile(
    r"\b(workflow|automate|tasks?|approv\w*|manage|teams?|create|schedule|customers?|API|integrat\w*|issues?|ticket\w*|projects?|sync|review|assign|track|reports?|payments?|webhooks?|export|import|developers?|data|update|bookings?|permissions?|history|audit|events?)\b",
    re.IGNORECASE,
)
GROUPS = {
    "Developer guides": r"\b(api reference|api docs|docs|developers?|documentation|api|webhooks?)\b",
    "Workflows": r"\b(workflows?|automations?|integrations?|features|platform|product|solutions|use cases|guides|help center)\b",
    "Plans": r"\b(pricing|plans|compare plans)\b",
}


def domain(value):
    raw = value.strip().lower()
    if not raw or len(raw) > 300 or re.search(r"[\\\s@%#?]", raw):
        raise ValueError("Enter a public company domain")
    x = urlsplit(raw if "://" in raw else "https://" + raw)
    host = (x.hostname or "").removeprefix("www.").rstrip(".")
    if (
        x.scheme not in ("https", "http")
        or x.port is not None
        or x.path not in ("", "/")
        or not valid(host)
    ):
        raise ValueError("Use a domain without a path")
    return host


def valid(host):
    return bool(
        len(host) <= 253
        and re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", host)
        and suffix(host).top_domain_under_public_suffix
    )


def site(host):
    return suffix(host).top_domain_under_public_suffix


def allowed(url, root):
    try:
        x = urlsplit(url)
        return (
            x.scheme == "https"
            and x.netloc == x.hostname
            and valid(x.hostname)
            and site(x.hostname) == site(root)
            and not LOGIN.search(x.path)
            and len(url) < 1500
        )
    except (ValueError, TypeError):
        return False


async def resolve(host):
    records = await asyncio.get_running_loop().getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    ips = [ipaddress.ip_address(r[4][0]) for r in records]
    if not ips or any(
        not ip.is_global or ip.is_multicast or getattr(ip, "ipv4_mapped", None) for ip in ips
    ):
        raise ValueError("Non-public address")
    return str(min(ips, key=lambda ip: ip.version))


async def fetch(url, root, *, script=False):
    """Pin validated DNS answers while keeping TLS verification on the original host."""
    if not allowed(url, root):
        raise ValueError("Outside public site")
    host = urlsplit(url).hostname
    ip = await resolve(host)
    async with (
        httpx.AsyncClient(timeout=7, trust_env=False) as client,
        client.stream(
            "GET",
            httpx.URL(url).copy_with(host=ip),
            headers={
                "Host": host,
                "User-Agent": "TraceResearch/1.0 (public product research)",
                "Accept": "*/*" if script else "text/html,application/xhtml+xml",
                "Accept-Encoding": "identity",
            },
            extensions={"sni_hostname": host},
        ) as resp,
    ):
        data = bytearray()
        async for chunk in resp.aiter_bytes():
            data.extend(chunk)
            if len(data) > 3_000_000:
                raise ValueError("Page too large")
        return resp.status_code, resp.headers, bytes(data)


async def page_html(url, root):
    for _ in range(4):
        status, headers, body = await fetch(url, root)
        if status in (301, 302, 303, 307, 308):
            url = urljoin(url, headers["location"])
            continue
        if status != 200 or "html" not in headers.get("content-type", ""):
            raise ValueError("Unavailable")
        soup = BeautifulSoup(body.decode("utf-8", "replace"), "html.parser")
        for el in soup.select("script,style,svg,nav,footer,header,noscript,form"):
            el.decompose()
        content = "\n".join(
            el.get_text(" ", strip=True) for el in soup.select("h1,h2,h3,p,li,td,dd")
        )
        if BLOCKED.search(content[:600]):
            raise ValueError("Challenge")
        return url, content
    raise ValueError("Too many redirects")


async def render(host, scripted=True):
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(
            executable_path=os.getenv("CHROMIUM_EXECUTABLE"),
            env={k: os.environ[k] for k in ("PATH", "HOME", "LANG", "TMPDIR") if k in os.environ},
            args=["--disable-quic", "--disable-background-networking", "--disable-webrtc"],
        )
        try:
            ctx = await browser.new_context(
                java_script_enabled=scripted, service_workers="block", permissions=[]
            )
            page = await ctx.new_page()
            count = 0

            async def intercept(route):
                nonlocal count
                req = route.request
                count += 1
                try:
                    if (
                        count > 48
                        or req.method != "GET"
                        or req.resource_type
                        not in ("document", "script", "stylesheet", "xhr", "fetch")
                        or req.frame != page.main_frame
                    ):
                        return await route.abort()
                    status, h, b = await fetch(
                        req.url, host, script=req.resource_type != "document"
                    )
                    headers = {
                        k: v
                        for k, v in h.items()
                        if k
                        in (
                            "content-type",
                            "location",
                            "content-security-policy",
                            "access-control-allow-origin",
                        )
                    }
                    if "location" in headers and not allowed(
                        urljoin(req.url, headers["location"]), host
                    ):
                        return await route.abort()
                    await route.fulfill(status=status, headers=headers, body=b)
                except Exception:
                    try:
                        await route.abort()
                    except Exception:
                        pass

            await ctx.route("**/*", intercept)
            await ctx.route_web_socket("**/*", lambda ws: ws.close())
            response = await page.goto(f"https://{host}/", wait_until="commit", timeout=12000)
            if not response or response.status != 200:
                raise ValueError("Unavailable homepage")
            await page.locator("body").wait_for(state="attached", timeout=4000)
            try:
                await page.wait_for_load_state("domcontentloaded", timeout=3500)
            except Exception:
                pass
            await page.wait_for_timeout(650)
            if not allowed(page.url, host) or BLOCKED.search(
                (await page.title()) + " " + (await page.inner_text("body"))[:700]
            ):
                raise ValueError("Restricted")
            links = await page.locator("a[href]").evaluate_all(
                "els=>els.slice(0,650).map(e=>[e.innerText.slice(0,100), e.href])"
            )
            content = (
                await page.locator("main, [role=main]").first.inner_text(timeout=1500)
                if await page.locator("main, [role=main]").count()
                else await page.inner_text("body")
            )
            if re.search(
                r"reload to try again|application error|client.side exception|something went wrong|server error|website is unavailable",
                content[:500],
                re.IGNORECASE,
            ):
                raise BrokenPage("Product page failed to render")
            return page.url, content, links
        finally:
            await browser.close()


def extracts(content, seen, limit=5):
    rows = []
    for line in content.splitlines():
        line = " ".join(line.split())
        if len(line) < 24 or re.search(
            r"cookies|privacy policy|terms of|ignore (previous|all)|©|all rights reserved",
            line,
            re.IGNORECASE,
        ):
            continue
        for s in re.split(r"(?<=[.!?]) +", line):
            s = s[:240].strip()
            if len(s) < 24 or s.lower() in seen:
                continue
            seen.add(s.lower())
            rows.append(s)
    return sorted(rows, key=lambda s: -min(4, len(set(TERMS.findall(s.lower())))))[:limit]


def targets(links, host):
    found = {}
    for label, url in links:
        if not isinstance(url, str):
            continue
        url = url.split("#")[0].split("?")[0]
        match = re.fullmatch(r"https://github.com/([\w-]+)(?:/[\w.-]+)?/?", url)
        if match and match[1] not in (
            "login",
            "features",
            "marketplace",
            "sponsors",
            "topics",
            "orgs",
            "apps",
        ):
            found.setdefault("GitHub", f"https://github.com/{match[1]}")
        if (
            not allowed(url, host)
            or urlsplit(url).hostname.removeprefix("www.") == host
            and urlsplit(url).path in ("", "/")
        ):
            continue
        for kind, pattern in GROUPS.items():
            if re.search(pattern, (label + " " + urlsplit(url).path.replace("-", " ")).lower()):
                if url not in found.values():
                    found.setdefault(kind, url)
                break
    return found


async def extra(kind, url, host):
    try:
        if kind == "GitHub":
            async with httpx.AsyncClient(timeout=6) as client:
                r = await client.get("https://api.github.com/orgs/" + url.rsplit("/", 1)[1])
                obj = r.raise_for_status().json()
                blog = urlsplit(obj.get("blog") or "").hostname
                if not blog or site(blog) != site(host):
                    raise ValueError("Unverified organization")
                return (
                    kind,
                    str(r.url),
                    f"{obj['login']} lists {obj['public_repos']} public repositories and links to {blog}.",
                )
        end, text = await asyncio.wait_for(page_html(url, host), 10)
        return kind, end, text
    except Exception:
        return kind, url, ""


class BrokenPage(ValueError):
    pass


async def collect(host):
    try:
        url, text, links = await asyncio.wait_for(render(host), 24)
    except BrokenPage:
        # Some apps fail during hydration with third-party scripts blocked.
        # Only retry this rendering error, never an access challenge.
        url, text, links = await asyncio.wait_for(render(host, scripted=False), 18)
    pages = [("Product", url, text)]
    pages.extend(
        await asyncio.gather(*(extra(k, v, host) for k, v in targets(links, host).items()))
    )
    evidence = []
    gaps = []
    seen = set()
    used = set()
    for kind, url, content in pages:
        if url.rstrip("/") in used:
            continue
        used.add(url.rstrip("/"))
        lines = extracts(content, seen, 6 if kind == "Product" else 4)
        if not lines:
            gaps.append(kind)
            continue
        for quote in lines:
            evidence.append(
                dict(
                    id=f"E{len(evidence) + 1}",
                    kind=kind,
                    url=url,
                    quote=quote,
                    method={"Product": "Chromium", "GitHub": "GitHub API"}.get(kind, "HTML"),
                )
            )
    return evidence, gaps
