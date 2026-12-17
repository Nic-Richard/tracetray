const { getRegistrableDomain, SHARED_HOSTS } = require("./tracking");

const bare = hostname => hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");

function ownAddress(site) {
    const raw = typeof site?.url === "string" ? site.url.trim() : "";
    if (!raw || /\s/.test(raw)) return null;
    try {
        const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
        if (url.protocol !== "http:" && url.protocol !== "https:") return null;
        return url.hostname === "localhost" || url.hostname.includes(".") ? url : null;
    } catch {
        return null;
    }
}

// A shared host can't identify a site on its own, so the site's address decides.
function siteDomain(site) {
    const own = ownAddress(site);
    const ownDomain = own ? getRegistrableDomain(own.hostname) : null;
    if (!site.domain) return ownDomain;
    return SHARED_HOSTS.has(site.domain) && ownDomain?.endsWith(`.${site.domain}`) ? ownDomain : site.domain;
}

function siteHome(site) {
    const own = ownAddress(site), domain = siteDomain(site);
    if (own && (!domain || getRegistrableDomain(own.hostname) === domain)) return own;
    return domain && !SHARED_HOSTS.has(domain) ? new URL(`https://${domain}`) : null;
}

function onSite(address, home) {
    if (!home) return false;
    try {
        const url = new URL(address);
        return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && bare(url.hostname) === bare(home.hostname) && url.port === home.port;
    } catch {
        return false;
    }
}

/** Another site or port. A subdomain isn't, so it keeps the pictures it has. */
function offSite(address, home) {
    try {
        const url = new URL(address);
        return url.port !== home.port || getRegistrableDomain(url.hostname) !== getRegistrableDomain(home.hostname);
    } catch {
        return true;
    }
}

module.exports = { ownAddress, siteDomain, siteHome, onSite, offSite };
