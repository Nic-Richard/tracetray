// Where a visit came from, named the way an owner would say it: a search engine or app, another page on the site,
// or no referrer. Kept free of database code so feature extraction can use it too.
const NAMED = [
    [/^(?:web)?mail\.|^outlook\./, "an email"],
    [/(?:^|\.)google\.[a-z]{2,3}(?:\.[a-z]{2})?$/, "Google"],
    [/(?:^|\.)(?:bing|duckduckgo)\.com$/, "a search engine"],
    [/(?:^|\.)instagram\.com$/, "Instagram"],
    [/(?:^|\.)(?:facebook\.com|fb\.com|fb\.me)$/, "Facebook"],
    [/(?:^|\.)reddit\.com$/, "Reddit"],
    [/(?:^|\.)(?:t\.co|twitter\.com|x\.com)$/, "X"],
    [/(?:^|\.)youtube\.com$/, "YouTube"],
    [/(?:^|\.)pinterest\.[a-z]{2,3}(?:\.[a-z]{2})?$/, "Pinterest"]
];

function sourceName(referrer, origin) {
    if (!referrer) return "no referrer";
    let url;
    try { url = new URL(referrer); } catch { return null; }
    if (url.origin === origin) {
        const first = url.pathname.split("/").filter(Boolean)[0];
        return !first ? "the home page" : `a ${first.replace(/s$/, "").replace(/-/g, " ")} page`;
    }
    const named = NAMED.find(([pattern]) => pattern.test(url.hostname));
    return named ? named[1] : url.hostname.replace(/^www\./, "");
}

module.exports = { sourceName };
