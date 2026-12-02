"""HTTPS transport for public MOEX ISS data. The custom root is scoped to ISS."""
from functools import lru_cache
from pathlib import Path
import ssl
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPSHandler, HTTPRedirectHandler, urlopen


class IssRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not is_iss(newurl):
            raise ValueError("ISS redirected outside its trusted HTTPS origin")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def is_iss(url):
    parsed = urlsplit(url)
    return parsed.scheme == "https" and parsed.hostname == "iss.moex.com" and parsed.port in (None, 443)


@lru_cache(maxsize=1)
def iss_opener():
    context = ssl.create_default_context()
    ca = Path(__file__).resolve().parents[1] / "data/metadata/moex-root.pem"
    context.load_verify_locations(cafile=str(ca))
    return build_opener(HTTPSHandler(context=context), IssRedirects())


def open_source(url, timeout):
    if is_iss(url):
        return iss_opener().open(url, timeout=timeout)
    return urlopen(url, timeout=timeout)
