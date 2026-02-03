import { useState } from 'react';
import { Download, Search, Loader2, Link as LinkIcon, Video } from 'lucide-react';

function App() {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const handleAnalyze = async () => {
    if (!url) return;
    setLoading(true);
    setError('');
    setResult(null);

    try {
      const response = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });

      const data = await response.json();

      if (!response.ok) throw new Error(data.error || 'Failed to analyze video');
      if (data.error) throw new Error(data.error);

      setResult(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDownload = (videoUrl, title, itag) => {
    // If it's YouTube, we MUST use our backend proxy because direct links allow expire or have IP limits.
    // We pass the ORIGINAL url (from the input state) + the itag to select quality.

    if (result && result.type === 'youtube') {
      const proxyUrl = `/api/download?url=${encodeURIComponent(url)}&title=${encodeURIComponent(title)}&itag=${itag}`;
      window.open(proxyUrl, '_blank');
      return;
    }

    // Generic M3U8/MP4 Proxy check
    if (result && result.type === 'generic') {
      // Use our proxy to download
      const proxyUrl = `/api/download?url=${encodeURIComponent(videoUrl)}&title=${encodeURIComponent(title)}&referer=${encodeURIComponent(url)}`;
      window.open(proxyUrl, '_blank');
    } else {
      // Fallback (shouldn't really happen if we cover both above)
      window.open(videoUrl, '_blank');
    }
  };

  const handleProxyDownload = (e, videoUrl, title) => {
    e.stopPropagation(); // Prevent triggering the main button
    if (!videoUrl) return;
    // Use proxy for 403/Forbidden links
    const proxyUrl = `/api/download?url=${encodeURIComponent(videoUrl)}&title=${encodeURIComponent(title)}&referer=${encodeURIComponent(url)}`;
    window.open(proxyUrl, '_blank');
  };

  return (
    <div className="container">
      <header style={{ textAlign: 'center', marginBottom: '3rem' }}>
        <h1 style={{ fontSize: '3rem', fontWeight: '800', marginBottom: '0.5rem', background: 'linear-gradient(to right, #818cf8, #c084fc)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
          InstaStream
        </h1>
        <p style={{ color: 'var(--text-dim)', fontSize: '1.2rem' }}>
          Universal Video Downloader
        </p>
      </header>

      <div className="glass-panel">
        <div className="input-group">
          <div style={{ position: 'relative', flex: 1 }}>
            <LinkIcon size={20} style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-dim)' }} />
            <input
              type="text"
              placeholder="Paste video URL here..."
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAnalyze()}
              style={{ paddingLeft: '3rem' }}
            />
          </div>
          <button onClick={handleAnalyze} disabled={loading || !url}>
            {loading ? <Loader2 className="spinner" /> : <Search size={20} />}
            Analyze
          </button>
        </div>

        {error && (
          <div style={{ background: 'rgba(239, 68, 68, 0.2)', color: '#fca5a5', padding: '1rem', borderRadius: '0.75rem', marginBottom: '1rem', border: '1px solid rgba(239, 68, 68, 0.3)' }}>
            ⚠️ {error}
          </div>
        )}

        {result && (
          <div className="result-card">
            <div className="thumbnail-container">
              {result.thumbnail ? (
                <img src={result.thumbnail} alt={result.title} className="thumbnail" />
              ) : (
                <div style={{ height: '200px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#1e293b' }}>
                  <Video size={48} color="#475569" />
                </div>
              )}
            </div>

            <div className="info-container">
              <h2 className="video-title">{result.title}</h2>

              <div className="download-options">
                {result.type === 'youtube' && result.videos && (
                  <>
                    {/* Deduplicate based on quality and mimetype */}
                    {Object.values(result.videos.reduce((acc, v) => {
                      if (!v.container) return acc;
                      const key = `${v.quality}-${v.container}`;
                      if (!acc[key]) acc[key] = v;
                      return acc;
                    }, {})).slice(0, 5).map((v, i) => (
                      <button
                        key={i}
                        className="download-btn"
                        onClick={() => handleDownload(v.url, result.title, v.itag)}
                      >
                        <Download size={18} />
                        {v.quality || 'Unknown'} - {v.container}
                        {!v.hasAudio && ' (No Audio)'}
                      </button>
                    ))}
                  </>
                )}

                {result.type === 'generic' && result.videos && (
                  result.videos.slice(0, 6).map((v, i) => (
                    <div key={`${v.url}-${i}`} style={{ display: 'flex', gap: '0.5rem', width: '100%' }}>
                      <button
                        className={`download-btn ${i === 0 ? 'primary' : ''}`}
                        onClick={() => !v.quality.includes('Encrypted') && handleDownload(v.url, result.title)}
                        disabled={v.quality.includes('Encrypted')}
                        style={{ position: 'relative', opacity: v.quality.includes('Encrypted') ? 0.5 : 1, flex: 1 }}
                      >
                        {v.quality.includes('Encrypted') ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <span>🔒 Encrypted (DRM)</span>
                          </div>
                        ) : (
                          <>
                            <Download size={18} />
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
                              <span>{v.quality}</span>
                              <span style={{ fontSize: '0.7em', opacity: 0.7 }}>
                                {v.type ? v.type.split('/')[1].toUpperCase() : 'VIDEO'}
                                {i === 0 && ' (Main)'}
                              </span>
                            </div>
                          </>
                        )}
                      </button>

                      {/* Secondary Proxy Button for 403 Fix */}
                      {!v.quality.includes('Encrypted') && (
                        <button
                          className="download-btn"
                          style={{ width: 'auto', padding: '0 1rem' }}
                          title="Use this if normal download fails (Fix 403)"
                          onClick={(e) => handleProxyDownload(e, v.url, result.title)}
                        >
                          <span style={{ fontSize: '1.2rem' }}>🛡️</span>
                        </button>
                      )}
                    </div>
                  ))
                )}

                {result.videos && result.videos.length === 0 && (
                  <p style={{ color: 'var(--text-dim)' }}>No downloadable streams found.</p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default App;
