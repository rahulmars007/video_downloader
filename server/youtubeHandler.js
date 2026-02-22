import ytDlp from 'yt-dlp-exec';

// Helper to validate YouTube URL (Simple Regex Check)
export const isYouTube = (url) => {
    return /^(https?:\/\/)?(www\.)?(youtube\.com|youtu\.be)\/.+$/.test(url);
};

// YouTube Analyzer using yt-dlp
export const analyzeYouTube = async (url) => {
    try {
        const output = await ytDlp(url, {
            dumpSingleJson: true,
            noWarnings: true,
            noCallHome: true,
            preferFreeFormats: true,
            flatPlaylist: true, // Needed for quick playlist analysis
        });

        // Check if it's a playlist
        if (output._type === 'playlist') {
            const videos = output.entries.map(entry => ({
                id: entry.id,
                title: entry.title,
                url: entry.url || `https://www.youtube.com/watch?v=${entry.id}`,
            }));

            return {
                type: 'youtube-playlist',
                title: output.title,
                thumbnail: output.thumbnails ? output.thumbnails[output.thumbnails.length - 1].url : '',
                videos: videos,
                videoCount: videos.length
            };
        }

        // --- Single Video Logic ---

        // Use the highest quality thumbnail
        const thumbnail = output.thumbnails ? output.thumbnails[output.thumbnails.length - 1].url : '';

        // Map formats
        const formats = output.formats ? output.formats.map(f => ({
            url: f.url,
            quality: f.format_note || f.resolution || 'Unknown',
            hasAudio: f.acodec !== 'none',
            hasVideo: f.vcodec !== 'none',
            container: f.ext,
            mimeType: f.ext === 'mp4' ? 'video/mp4' : `video/${f.ext}`,
            itag: f.format_id,
            height: f.height
        })) : [];

        // Filter valid formats (e.g. must have video)
        const videoFormats = formats.filter(f => f.hasVideo);

        // Sort by height desc
        videoFormats.sort((a, b) => (b.height || 0) - (a.height || 0));

        return {
            type: 'youtube',
            title: output.title,
            thumbnail: thumbnail,
            duration: output.duration,
            videos: videoFormats
        };

    } catch (error) {
        console.error("YouTube analysis error:", error);
        return { error: error.message };
    }
};

// YouTube Downloader Stream using yt-dlp (piping stdout)
export const downloadYouTube = async (url, res, itag) => {
    try {
        console.log(`Starting yt-dlp download for ${url} (itag: ${itag})`);

        // If an itag is provided, we try to use it, but typically with yt-dlp we specify format by robust height/quality selectors.
        // If 'itag' is passed from our analyze step (which corresponds to format_id), we can use -f format_id
        // BUT: format_id in yt-dlp might be video-only. We want to ensure we get audio.
        // Best approach: "bestvideo[height<=X]+bestaudio/best[height<=X]"

        // If we strictly follow the itag passed from analyze:
        // If that itag is video-only, yt-dlp -f itag will download video only.
        // We need to merge.

        let formatSelector = 'bestvideo+bestaudio/best';
        if (itag) {
            // Check if we can determine height from the itag request or if we should just trust "best".
            // If the user selected a specific quality in the UI, we should try to match it.
            // Using strict format_id might fail if it's video only and we don't merge.
            // yt-dlp supports -f "format_id+bestaudio/best" to merge.
            formatSelector = `${itag}+bestaudio/best`;
        }

        const subprocess = ytDlp.exec(url, {
            output: '-',
            format: formatSelector,
            // You might need to specify path to python if not in env, but checking earlier showed it is.
        });

        // Pipe stdout to response
        subprocess.stdout.pipe(res);

        subprocess.stderr.on('data', (data) => {
            // console.log(`yt-dlp stderr: ${data}`);
        });

        subprocess.on('close', (code) => {
            console.log(`yt-dlp process exited with code ${code}`);
        });

        // Kill process if client disconnects
        res.on('close', () => {
            // subprocess.kill(); // yt-dlp-exec wrapper return might have kill method or we kill child
            // The object returned by .exec IS a ChildProcess
            subprocess.kill();
        });

    } catch (error) {
        console.error("YouTube download error:", error);
        if (!res.headersSent) res.status(500).send('Error initiating download');
    }
};
