/// <reference path="./onlinestream-provider.d.ts" />

class Provider {
    base = "https://otakudesu.show"
    ajax = "https://otakudesu.show/wp-admin/admin-ajax.php"
    ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"

    // Kode "action" dari admin-ajax.php (didapat dari tab Network).
    // Kalau suatu saat mirror berhenti jalan, cek apakah kode ini berubah.
    actionNonce = "aa1208d27f29ca340c92c66d1926f13f"
    actionMirror = "2a3505c93b0035d3f455df82bf976b84"

    // Mirror yang didukung (Mega sengaja dilewati)
    mirrors = ["odcdn", "abyss", "ondesuhd", "odstream", "filedon"]

    getSettings() {
        return {
            episodeServers: ["desustream"].concat(this.mirrors),
            supportsDub: false,
        }
    }

    // ---------- helper ----------

    async get(url, referer) {
        const res = await fetch(url, {
            headers: { "User-Agent": this.ua, "Referer": referer || this.base + "/" },
        })
        if (!res.ok) throw new Error(`HTTP ${res.status} untuk ${url}`)
        return await res.text()
    }

    async post(body, referer) {
        const res = await fetch(this.ajax, {
            method: "POST",
            headers: {
                "User-Agent": this.ua,
                "Referer": referer,
                "Origin": this.base,
                "X-Requested-With": "XMLHttpRequest",
                "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
            },
            body: body,
        })
        if (!res.ok) throw new Error(`HTTP ${res.status} (admin-ajax)`)
        return JSON.parse(await res.text())
    }

    // Decode base64 tanpa bergantung pada atob()
    b64decode(s) {
        const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
        s = String(s).replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/]/g, "")
        let bits = 0, acc = 0, out = ""
        for (let i = 0; i < s.length; i++) {
            acc = (acc << 6) | chars.indexOf(s[i])
            bits += 6
            if (bits >= 8) {
                bits -= 8
                out += String.fromCharCode((acc >> bits) & 0xff)
                acc &= (1 << bits) - 1
            }
        }
        return out
    }

    // Buka halaman player dan ambil URL video langsung (mp4 / m3u8)
    async resolveVideo(iframe, referer) {
        const playerHtml = await this.get(iframe, referer)
        const clean = playerHtml
            .replace(/\\\//g, "/")
            .replace(/\\u002F/gi, "/")
            .replace(/&quot;/g, '"')
            .replace(/&amp;/g, "&")
        const find = (re) => { const m = clean.match(re); return m ? m[0] : null }

        let src =
            find(/https?:\/\/cdn\.odcloud\.net\/[^"'\s<>\\]+\.mp4[^"'\s<>\\]*/i) ||
            find(/https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>\\]*/i) ||
            find(/https?:\/\/[^"'\s<>\\]+\.mp4[^"'\s<>\\]*/i)

        if (!src) {
            const pdoc = LoadDoc(playerHtml)
            src = pdoc("video source").first().attr("src") || pdoc("video").first().attr("src") || null
        }
        if (!src) throw new Error("URL video tidak ditemukan di halaman player")

        return { url: src, type: /\.m3u8/i.test(src) ? "m3u8" : "mp4" }
    }

    // ---------- search & episode ----------

    // Cari anime. Pola URL search WordPress: /?s=...&post_type=anime
    // Buang penanda season/part dari judul
    stripSeason(t) {
        return t
            .replace(/\b\d+(st|nd|rd|th)\s+season\b/gi, " ")
            .replace(/\bseason\s*\d+\b/gi, " ")
            .replace(/\b(part|cour)\s*\d+\b/gi, " ")
            .replace(/\bs\d+(p\d+)?\b/gi, " ")
            .replace(/\s+/g, " ")
            .trim()
    }

    // Susun daftar kata kunci pencarian, dari yang paling spesifik ke yang longgar
    buildQueries(opts) {
        const titles = [opts.media.romajiTitle, opts.media.englishTitle, opts.query].filter(Boolean)
        const out = []
        const add = (s) => {
            s = (s || "").replace(/[:!?"'()]/g, " ").replace(/\s+/g, " ").trim()
            if (s.length >= 2 && !out.some(x => x.toLowerCase() === s.toLowerCase())) out.push(s)
        }
        for (const t of titles) {
            add(t)
            add(t.replace(/\b(\d+)(st|nd|rd|th)\s+season\b/gi, "Season $1"))
        }
        for (const t of titles) {
            const base = this.stripSeason(t)
            add(base)
            add(base.split(" ").slice(0, 4).join(" "))
        }
        // Situs sering memakai judul pendek: ambil bagian sebelum ":" dan variasi tanpa simbol "×"
        for (const t of titles) {
            const head = t.split(":")[0]
            add(head)
            add(head.replace(/[×x]/g, " "))
            add(this.stripSeason(head))
        }
        return out
    }

    async search(opts) {
        const queries = this.buildQueries(opts)
        const baseWords = this.stripSeason(opts.media.romajiTitle || opts.query)
            .toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3)
        const need = Math.min(2, baseWords.length)
        const results = []

        for (const q of queries) {
            let html
            try {
                html = await this.get(`${this.base}/?s=${encodeURIComponent(q)}&post_type=anime`)
            } catch (e) { continue }
            const doc = LoadDoc(html)

            doc("a[href*='/anime/']").each((i, el) => {
                const href = el.attr("href")
                if (!href || href.replace(/\/$/, "").endsWith("/anime")) return
                const title = (el.text() || el.attr("title") || "").trim()
                if (!title) return
                if (results.some(r => r.url === href)) return

                // Buang hasil yang tidak nyambung (misalnya rekomendasi di sidebar)
                const low = title.toLowerCase()
                const hit = baseWords.filter(w => low.includes(w)).length
                if (need > 0 && hit < need) return

                results.push({
                    id: href.replace(/\/$/, "").split("/").pop(),
                    url: href,
                    title: title.replace(/\s*Subtitle Indonesia$/i, ""),
                    subOrDub: "sub",
                })
            })

            // Berhenti begitu ada hasil yang nyambung
            if (results.length) break
        }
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

        episodes.sort((a, b) => a.number - b.number)
        return episodes
    }

    // ---------- server video ----------

    // Coba server yang dipilih dulu. Kalau gagal, otomatis coba server lain
    // supaya Seanime tidak langsung pindah ke provider lain.
    async findEpisodeServer(episode, server) {
        const all = ["desustream"].concat(this.mirrors)
        const order = [server].concat(all.filter(s => s !== server))
        let lastErr = null

        for (const s of order) {
            try {
                const r = s === "desustream"
                    ? await this.defaultServer(episode, s)
                    : await this.mirrorServer(episode, s)
                r.server = server
                return r
            } catch (e) {
                lastErr = e
                if (typeof console !== "undefined") console.log(`[otakudesu] server ${s} gagal: ${e}`)
            }
        }
        throw new Error("semua server gagal. Error terakhir: " + lastErr)
    }

    // Player default di halaman episode (iframe desustream)
    async defaultServer(episode, server) {
        const html = await this.get(episode.url)
        const doc = LoadDoc(html)

        let iframe = doc("iframe").first().attr("src")
        if (!iframe) {
            const m = html.match(/https?:\/\/[^"'\s]*desustream[^"'\s]*/i)
            iframe = m ? m[0] : null
        }
        if (!iframe) throw new Error("iframe player tidak ketemu")

        const v = await this.resolveVideo(iframe, episode.url)
        const q = v.url.match(/_(\d{3,4})p/i)

        return {
            server: server,
            headers: { "Referer": new URL(iframe).origin + "/", "User-Agent": this.ua },
            videoSources: [
                { url: v.url, type: v.type, quality: q ? q[1] + "p" : "auto", subtitles: [] },
            ],
        }
    }

    // Baca daftar mirror dari halaman episode.
    // Tiap tombol mirror menyimpan {"id":..,"i":..,"q":".."} dalam atribut data-content (base64).
    readMirrors(doc) {
        const list = []
        doc("a[data-content]").each((i, el) => {
            try {
                const info = JSON.parse(this.b64decode(el.attr("data-content")))
                const name = (el.text() || "").trim().toLowerCase()
                if (name && info && info.id !== undefined) {
                    list.push({ name: name, id: info.id, i: info.i, q: String(info.q) })
                }
            } catch (e) { /* abaikan tombol yang formatnya beda */ }
        })
        return list
    }

    async mirrorServer(episode, server) {
        const html = await this.get(episode.url)
        const all = this.readMirrors(LoadDoc(html))
        if (!all.length) {
            throw new Error("daftar mirror tidak terbaca dari halaman episode (atribut data-content tidak ada)")
        }

        const mine = all.filter(m => m.name === server)
        if (!mine.length) throw new Error(`mirror "${server}" tidak tersedia di episode ini`)

        // Langkah 1: ambil nonce
        const nonceRes = await this.post("action=" + this.actionNonce, episode.url)
        const nonce = nonceRes.data
        if (!nonce) throw new Error("nonce tidak didapat dari admin-ajax")

        // Kualitas tertinggi dulu
        mine.sort((a, b) => parseInt(b.q) - parseInt(a.q))

        const sources = []
        let refOrigin = null

        for (const m of mine) {
            try {
                // Langkah 2: minta embed untuk mirror + kualitas ini
                const body = `id=${m.id}&i=${m.i}&q=${encodeURIComponent(m.q)}&nonce=${nonce}&action=${this.actionMirror}`
                const r = await this.post(body, episode.url)
                const frag = this.b64decode(r.data)
                const mm = frag.match(/src=["']([^"']+)["']/i)
                if (!mm) continue

                const iframe = mm[1]
                const v = await this.resolveVideo(iframe, episode.url)
                if (!refOrigin) refOrigin = new URL(iframe).origin + "/"
                sources.push({ url: v.url, type: v.type, quality: m.q, subtitles: [] })
            } catch (e) {
                // lewati kualitas yang gagal, coba yang lain
            }
        }

        if (!sources.length) {
            throw new Error(`mirror "${server}" gagal diambil videonya (coba server lain)`)
        }

        return {
            server: server,
            headers: { "Referer": refOrigin || this.base + "/", "User-Agent": this.ua },
            videoSources: sources,
        }
    }
}
