// Disable ytdl-core debug file generation
process.env.YTDL_NO_DEBUG_FILE = "1";

import express from 'express';
import cors from 'cors';
import fetch from 'node-fetch';
import * as cheerio from 'cheerio';
// import ytdl from 'ytdl-core'; // Removed - using new handler
import { spawn } from 'child_process';
import { isYouTube, analyzeYouTube, downloadYouTube } from './youtubeHandler.js';

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());

// Helper to validate YouTube URL (Delegated to module)
// const isYouTube = (url) => { ... }

// Helper to guess quality from URL
const getQualityFromUrl = (src) => {
    if (/1080[p|P]/.test(src)) return '1080p';
    if (/720[p|P]/.test(src)) return '720p';
    if (/480[p|P]/.test(src)) return '480p';
    if (/360[p|P]/.test(src)) return '360p';
    if (/HD|hd/.test(src)) return 'HD';
    if (/SD|sd/.test(src)) return 'SD';
    return null;
};

// M3U8 Parser
const parseM3u8 = async (masterUrl) => {
    try {
        const response = await fetch(masterUrl);
        const text = await response.text();
        const streams = [];

        if (text.includes('#EXT-X-KEY')) {
            streams.push({
                url: masterUrl,
                type: 'application/x-mpegURL',
                quality: 'Encrypted (DRM)',
                customMessage: 'Key must be specified'
            });
            return streams;
        }

        const lines = text.split('\n');
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].includes('#EXT-X-STREAM-INF')) {
                const resolutionMatch = lines[i].match(/RESOLUTION=(\d+)x(\d+)/);
                const bandwidthMatch = lines[i].match(/BANDWIDTH=(\d+)/);
                let url = lines[i + 1]?.trim();

                if (url && !url.startsWith('#')) {
                    if (!url.startsWith('http')) {
                        const baseUrl = masterUrl.substring(0, masterUrl.lastIndexOf('/') + 1);
                        url = new URL(url, baseUrl).href;
                    }

                    let quality = 'Unknown Quality';
                    if (resolutionMatch) {
                        const height = parseInt(resolutionMatch[2]);
                        if (height >= 2160) quality = '4k';
                        else if (height >= 1440) quality = '2k';
                        else if (height >= 1080) quality = '1080p';
                        else if (height >= 720) quality = '720p';
                        else if (height >= 480) quality = '480p';
                        else quality = `${height}p`;
                    } else if (bandwidthMatch) {
                        quality = `Bitrate: ${Math.round(parseInt(bandwidthMatch[1]) / 1000)}k`;
                    }

                    streams.push({
                        url,
                        type: 'application/x-mpegURL',
                        quality: quality,
                        source: 'm3u8_variant'
                    });
                }
            }
        }

        if (streams.length === 0) {
            streams.push({
                url: masterUrl,
                type: 'application/x-mpegURL',
                quality: getQualityFromUrl(masterUrl) || 'Unknown Quality',
                source: 'm3u8_master'
            });
        }

        return streams;

    } catch (e) {
        console.error("Error parsing m3u8:", e);
        // Fallback: return the original url
        return [{
            url: masterUrl,
            type: 'application/x-mpegURL',
            quality: 'Unknown (Parse Error)',
            source: 'm3u8_fallback'
        }];
    }
};

// Generic Analyzer
const analyzeGeneric = async (url) => {
    try {
        const response = await fetch(url, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
            }
        });
        const html = await response.text();
        const $ = cheerio.load(html);
        let title = $('title').text() || 'Unknown Video';
        let thumbnail = $('meta[property="og:image"]').attr('content') || '';

        const foundVideos = new Map();

        // 1. High Priority: Meta Tags
        const metaTags = [
            'meta[property="og:video"]',
            'meta[property="og:video:url"]',
            'meta[property="og:video:secure_url"]',
            'meta[name="twitter:player:stream"]'
        ];

        for (const tag of metaTags) {
            const src = $(tag).attr('content');
            if (src) {
                if (src.includes('.m3u8')) {
                    const variants = await parseM3u8(src);
                    variants.forEach(v => foundVideos.set(v.url, { ...v, source: 'meta' }));
                } else if (src.includes('.mp4')) {
                    foundVideos.set(src, {
                        url: src,
                        type: 'video/mp4',
                        quality: getQualityFromUrl(src) || 'Unknown Quality',
                        source: 'meta'
                    });
                }
            }
        }

        // 2. DOM Video Tags
        $('video source').each((_, el) => {
            const src = $(el).attr('src');
            if (src && !foundVideos.has(src)) {
                foundVideos.set(src, {
                    url: src,
                    type: 'video/mp4',
                    quality: getQualityFromUrl(src) || 'Unknown Quality',
                    source: 'dom'
                });
            }
        });
        $('video').each((_, el) => {
            const src = $(el).attr('src');
            if (src && !foundVideos.has(src)) {
                foundVideos.set(src, {
                    url: src,
                    type: 'video/mp4',
                    quality: getQualityFromUrl(src) || 'Unknown Quality',
                    source: 'dom'
                });
            }
            const poster = $(el).attr('poster');
            if (poster && !thumbnail) thumbnail = poster;
        });

        // 3. Regex Fallback
        const m3u8Matches = html.matchAll(/https?:[^"']+\.m3u8/g);
        for (const match of m3u8Matches) {
            if (!foundVideos.has(match[0])) {
                const variants = await parseM3u8(match[0]);
                variants.forEach(v => foundVideos.set(v.url, { ...v, source: 'regex' }));
            }
        }

        const mp4Matches = html.matchAll(/https?:[^"']+\.mp4/g);
        for (const match of mp4Matches) {
            if (!foundVideos.has(match[0])) {
                foundVideos.set(match[0], {
                    url: match[0],
                    type: 'video/mp4',
                    quality: getQualityFromUrl(match[0]) || 'Unknown Quality',
                    source: 'regex'
                });
            }
        }

        let finalVideos = Array.from(foundVideos.values());

        const qualityRank = { '4k': 6, '2k': 5, '1080p': 4, '720p': 3, 'HD': 2.5, '480p': 2, '360p': 1, 'SD': 0.5 };

        finalVideos.sort((a, b) => {
            if (a.quality.includes('Encrypted')) return 1;
            if (b.quality.includes('Encrypted')) return -1;
            const qA = qualityRank[a.quality] || 0;
            const qB = qualityRank[b.quality] || 0;
            return qB - qA;
        });

        return {
            type: 'generic',
            title,
            thumbnail,
            videos: finalVideos,
            hasEncrypted: finalVideos.some(v => v.quality.includes('Encrypted'))
        };
    } catch (error) {
        console.error("Generic analysis error:", error);
        return { error: error.message };
    }
};

// YouTube Analyzer (Delegated to module)
// const analyzeYouTube = async (url) => { ... }

app.post('/api/analyze', async (req, res, next) => {
    try {
        const { url } = req.body;
        if (!url) return res.status(400).json({ error: 'URL is required' });

        console.log(`Analyzing: ${url}`);

        if (isYouTube(url)) {
            console.log("Detected YouTube URL");
            const result = await analyzeYouTube(url);
            if (result.error) return res.status(400).json(result);
            return res.json(result);
        } else {
            console.log("Detected Generic URL");
            const result = await analyzeGeneric(url);
            if (result.error) return res.status(400).json(result);
            return res.json(result);
        }
    } catch (error) {
        next(error);
    }
});

// Proxy Download endpoint (Fixes 403 Forbidden & Merges M3U8 to MP4)
app.get('/api/download', async (req, res, next) => {
    try {
        const { url, title, referer } = req.query;
        if (!url) return res.status(400).send('No URL provided');

        console.log(`Processing download: ${url}`);

        // High Priority: Check if it's a YouTube URL first
        // We delegate completely to the YouTube handler for streaming
        if (isYouTube(url)) {
            console.log("Detected YouTube Download Request");
            // User might pass 'itag' in query if the frontend supports it, otherwise default
            const { itag } = req.query;
            const safeTitle = (title || 'youtube_video').replace(/[^a-z0-9]/gi, '_');

            res.setHeader('Content-Disposition', `attachment; filename="${safeTitle}.mp4"`);
            res.setHeader('Content-Type', 'video/mp4');

            return await downloadYouTube(url, res, itag);
        }

        const safeTitle = (title || 'video').replace(/[^a-z0-9]/gi, '_');

        // Check if it's an M3U8 (playlist)
        if (url.includes('.m3u8')) {
            console.log("Detected M3U8 - Starting FFmpeg Stream Conversion...");

            // Headers for MP4 download
            res.setHeader('Content-Type', 'video/mp4');
            res.setHeader('Content-Disposition', `attachment; filename="${safeTitle}.mp4"`);

            // Spawn FFmpeg process
            const ffmpegArgs = [
                '-headers', `Referer: ${referer || 'https://www.google.com/'}\r\nUser-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36\r\n`,
                '-i', url,
                '-c', 'copy',
                '-bsf:a', 'aac_adtstoasc',
                '-f', 'mp4',
                '-movflags', 'frag_keyframe+empty_moov',
                'pipe:1'
            ];

            const ffmpeg = spawn('ffmpeg', ffmpegArgs);

            ffmpeg.stdout.pipe(res);

            ffmpeg.stderr.on('data', (data) => {
                // console.log(`FFmpeg stderr: ${data}`);
            });

            ffmpeg.on('close', (code) => {
                console.log(`FFmpeg process exited with code ${code}`);
            });

            // Cleanup if client disconnects
            req.on('close', () => {
                console.log('Client disconnected, killing FFmpeg process');
                ffmpeg.kill();
            });

            return;
        }

        // Existing Logic for direct MP4/other files
        // Fetch with spoofed headers
        const response = await fetch(url, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Referer': referer || 'https://www.google.com/',
                'Accept': '*/*'
            }
        });

        if (!response.ok) {
            console.error(`Proxy error: ${response.status} ${response.statusText}`);
            return res.status(response.status).send(`Failed to fetch video: ${response.statusText}`);
        }

        // Forward headers properly
        const contentType = response.headers.get('content-type');
        const contentLength = response.headers.get('content-length');

        if (contentType) res.setHeader('Content-Type', contentType);
        if (contentLength) res.setHeader('Content-Length', contentLength);

        // Force download with filename
        const ext = contentType?.includes('mpegurl') ? 'm3u8' : 'mp4';

        // Force 'attachment' to trigger actual file download
        res.setHeader('Content-Disposition', `attachment; filename="${safeTitle}.${ext}"`);

        response.body.pipe(res);
    } catch (error) {
        if (!res.headersSent) {
            next(error);
        } else {
            console.error("Error after headers sent:", error);
        }
    }
});

// Global Error Handler
app.use((err, req, res, next) => {
    console.error("Global Server Error:", err);
    res.status(500).json({ error: "Internal Server Error", details: err.message });
});

app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});
