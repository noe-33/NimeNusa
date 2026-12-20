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
        const html = await this.get(`${this.base}/anime/${id}/`)
        const doc = LoadDoc(html)
        const episodes = []

        doc("a[href*='/episode/']").each((i, el) => {
            const url = el.attr("href")
            const text = (el.text() || "").trim()
            const m = text.match(/Episode\s+(\d+(?:\.\d+)?)/i)
            if (!m) return
            if (episodes.some(e => e.url === url)) return
            episodes.push({
                id: url.replace(/\/$/, "").split("/").pop(),
                number: parseFloat(m[1]),
                url: url,
                title: text.replace(/\s*Subtitle Indonesia$/i, ""),
            })
        })

        // Situs menampilkan episode terbaru di atas, urutkan naik
        episodes.sort((a, b) => a.number - b.number)
        return episodes
    }

    // Ambil link video dari halaman episode
    async findEpisodeServer(episode, server) {
        const html = await this.get(episode.url)
        const doc = LoadDoc(html)

        // Player default: iframe ke desustream.net
        let iframe = doc("iframe").first().attr("src")
        if (!iframe) {
            const m = html.match(/https?:\/\/[^"'\s]*desustream[^"'\s]*/i)
            iframe = m ? m[0] : null
        }
        if (!iframe) throw new Error("iframe player tidak ketemu")

        const playerHtml = await this.get(iframe, episode.url)

        // Cari URL video di halaman player. Contoh asli:
        // https://cdn.odcloud.net/anime/Otakudesu.io_YCD.S2P2--11_720p.mp4
        const clean = playerHtml.replace(/\\\//g, "/")
        const find = (re) => { const m = clean.match(re); return m ? m[0] : null }

        let src =
            find(/https?:\/\/cdn\.odcloud\.net\/[^"'\s<>\\]+\.mp4[^"'\s<>\\]*/i) ||
            find(/https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>\\]*/i) ||
            find(/https?:\/\/[^"'\s<>\\]+\.mp4[^"'\s<>\\]*/i)

        // Cadangan: ambil dari tag <video>/<source> kalau ada
        if (!src) {
            const pdoc = LoadDoc(playerHtml)
            src = pdoc("video source").first().attr("src") || pdoc("video").first().attr("src") || null
        }
        if (!src) throw new Error("URL video tidak ditemukan di halaman player")

        const isHls = /\.m3u8/i.test(src)
        const q = src.match(/_(\d{3,4})p/i)

        return {
            server: server,
            headers: { "Referer": new URL(iframe).origin + "/", "User-Agent": this.ua },
            videoSources: [
                {
                    url: src,
                    type: isHls ? "m3u8" : "mp4",
                    quality: q ? q[1] + "p" : "auto",
                    subtitles: [],
                },
            ],
        }
    }
}
