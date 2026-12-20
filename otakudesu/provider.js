/// <reference path="./onlinestream-provider.d.ts" />

class Provider {
    base = "https://otakudesu.show"
    ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"

    getSettings() {
        return {
            episodeServers: ["desustream"],
            supportsDub: false,
        }
    }

    async get(url, referer) {
        const res = await fetch(url, {
            headers: { "User-Agent": this.ua, "Referer": referer || this.base + "/" },
        })
        if (!res.ok) throw new Error(`HTTP ${res.status} untuk ${url}`)
        return await res.text()
    }

    // Cari anime. Pola URL search WordPress: /?s=...&post_type=anime
    async search(opts) {
        const q = opts.media.romajiTitle || opts.query
        const html = await this.get(`${this.base}/?s=${encodeURIComponent(q)}&post_type=anime`)
        const doc = LoadDoc(html)
        const results = []

        // Ambil semua link yang menuju /anime/<slug>/
        doc("a[href*='/anime/']").each((i, el) => {
            const href = el.attr("href")
            if (!href || href.replace(/\/$/, "").endsWith("/anime")) return
            const title = (el.text() || el.attr("title") || "").trim()
            if (!title) return
            if (results.some(r => r.url === href)) return
            results.push({
                id: href.replace(/\/$/, "").split("/").pop(),
                url: href,
                title: title.replace(/\s*Subtitle Indonesia$/i, ""),
                subOrDub: "sub",
            })
        })
        return results
    }

    // Ambil daftar episode dari halaman detail anime
    async findEpisodes(id) {
        const html =
