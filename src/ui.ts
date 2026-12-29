export const DEMO_HTML = `<!doctype html>
<html lang="ro">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Edge Agent // Hermes Autonomous Executive Suite</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
  :root {
    --bg-base: #06080d;
    --bg-surface: #0b0f19;
    --bg-card: #111726;
    --bg-card-hover: #172033;
    --border: #1d263b;
    --border-glow: rgba(59, 130, 246, 0.35);
    --border-focus: #3b82f6;
    --primary: #3b82f6;
    --primary-hover: #2563eb;
    --primary-glow: rgba(59, 130, 246, 0.25);
    --secondary: #8b5cf6;
    --secondary-glow: rgba(139, 92, 246, 0.25);
    --accent-green: #10b981;
    --accent-green-glow: rgba(16, 185, 129, 0.25);
    --accent-orange: #f59e0b;
    --text-main: #f8fafc;
    --text-muted: #94a3b8;
    --text-dim: #64748b;
    --code-bg: #090c14;
  }

  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
    background: var(--bg-base);
    color: var(--text-main);
    height: 100vh;
    display: flex;
    overflow: hidden;
  }

  .ambient-bg {
    position: fixed;
    inset: 0;
    background:
      radial-gradient(circle at 15% 20%, rgba(59, 130, 246, 0.08) 0%, transparent 40%),
      radial-gradient(circle at 85% 80%, rgba(139, 92, 246, 0.06) 0%, transparent 45%),
      radial-gradient(circle at 50% 50%, rgba(16, 185, 129, 0.03) 0%, transparent 60%);
    pointer-events: none;
    z-index: 0;
  }

  /* Sidebar */
  #sidebar {
    width: 290px;
    background: var(--bg-surface);
    border-right: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    position: relative;
    z-index: 10;
  }

  .brand {
    padding: 20px 22px;
    border-bottom: 1px solid var(--border);
    display: flex;
    align-items: center;
    gap: 14px;
    background: linear-gradient(180deg, rgba(255,255,255,0.02) 0%, transparent 100%);
  }

  .brand-logo {
    width: 40px;
    height: 40px;
    background: linear-gradient(135deg, var(--primary), var(--secondary));
    border-radius: 12px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 800;
    font-size: 18px;
    color: #fff;
    box-shadow: 0 0 20px var(--primary-glow);
    position: relative;
  }
  .brand-logo::after {
    content: '';
    position: absolute;
    inset: -1px;
    border-radius: 13px;
    background: linear-gradient(135deg, rgba(255,255,255,0.4), transparent);
    pointer-events: none;
  }

  .brand-info h1 {
    font-size: 15px;
    font-weight: 700;
    letter-spacing: -0.3px;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .brand-info p {
    font-size: 11px;
    color: var(--text-dim);
    font-family: 'JetBrains Mono', monospace;
  }

  .live-tag {
    font-size: 10px;
    padding: 2px 6px;
    background: rgba(16, 185, 129, 0.15);
    color: var(--accent-green);
    border: 1px solid rgba(16, 185, 129, 0.3);
    border-radius: 999px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.5px;
  }

  /* Navigation Links */
  .nav-tabs {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 14px 16px;
    border-bottom: 1px solid var(--border);
  }

  .nav-btn {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;
    background: transparent;
    border: 1px solid transparent;
    border-radius: 8px;
    color: var(--text-muted);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s;
    text-align: left;
    width: 100%;
  }
  .nav-btn:hover {
    background: var(--bg-card);
    color: var(--text-main);
  }
  .nav-btn.active {
    background: var(--bg-card);
    border-color: var(--primary);
    color: #fff;
    box-shadow: 0 0 15px var(--primary-glow);
  }
  .nav-btn svg {
    width: 18px;
    height: 18px;
    flex: none;
    stroke: currentColor;
    fill: none;
    stroke-width: 1.7;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .sidebar-content {
    flex: 1;
    overflow-y: auto;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }

  .sidebar-section-title {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.6px;
    color: var(--text-dim);
    margin-bottom: 10px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .session-card {
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .session-input-wrap { display: flex; gap: 6px; }
  .session-input {
    flex: 1;
    background: #080b12;
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 7px 10px;
    color: var(--text-main);
    font-size: 12px;
    font-family: 'JetBrains Mono', monospace;
    outline: none;
  }
  .session-input:focus { border-color: var(--border-focus); }

  .session-btn {
    background: #182030;
    border: 1px solid var(--border);
    color: var(--text-main);
    border-radius: 6px;
    padding: 0 10px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s;
  }
  .session-btn:hover { background: var(--primary); border-color: var(--primary); }

  /* Telemetry Badges */
  .telemetry-list { display: flex; flex-direction: column; gap: 6px; }
  .telemetry-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 8px;
    font-size: 12px;
  }
  .telemetry-label { display: flex; align-items: center; gap: 8px; color: var(--text-muted); }
  .dot { width: 6px; height: 6px; border-radius: 50%; }
  .dot.green { background: var(--accent-green); box-shadow: 0 0 8px var(--accent-green-glow); }
  .dot.blue { background: var(--primary); box-shadow: 0 0 8px var(--primary-glow); }
  .telemetry-val { font-family: 'JetBrains Mono', monospace; font-size: 11px; font-weight: 600; }

  /* Sidebar Footer */
  .sidebar-footer {
    padding: 14px 16px;
    border-top: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    background: #080b12;
  }
  .user-badge { display: flex; align-items: center; gap: 10px; font-size: 12px; }
  .user-avatar {
    width: 28px;
    height: 28px;
    border-radius: 8px;
    background: linear-gradient(135deg, #1e293b, #334155);
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 700;
    font-size: 11px;
    color: #94a3b8;
  }
  .logout-btn {
    background: transparent;
    border: none;
    color: var(--text-dim);
    font-size: 12px;
    cursor: pointer;
    padding: 4px 8px;
    border-radius: 4px;
    transition: color 0.15s;
    text-decoration: none;
  }
  .logout-btn:hover { color: #f87171; }

  /* Main Workspace */
  #main {
    flex: 1;
    display: flex;
    flex-direction: column;
    background: transparent;
    position: relative;
    z-index: 1;
    overflow: hidden;
  }

  .top-header {
    height: 64px;
    padding: 0 28px;
    border-bottom: 1px solid var(--border);
    background: rgba(11, 15, 25, 0.75);
    backdrop-filter: blur(16px);
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .header-agent-meta { display: flex; align-items: center; gap: 12px; }
  .header-agent-title { font-weight: 700; font-size: 15px; letter-spacing: -0.3px; }
  .model-pill {
    font-family: 'JetBrains Mono', monospace;
    font-size: 11px;
    padding: 4px 8px;
    background: rgba(59, 130, 246, 0.12);
    border: 1px solid rgba(59, 130, 246, 0.3);
    color: #93c5fd;
    border-radius: 6px;
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .header-actions { display: flex; gap: 8px; }
  .header-btn {
    background: var(--bg-card);
    border: 1px solid var(--border);
    color: var(--text-muted);
    font-size: 12px;
    padding: 6px 12px;
    border-radius: 8px;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 6px;
    transition: all 0.15s;
  }
  .header-btn:hover { background: var(--bg-card-hover); color: var(--text-main); border-color: var(--border-glow); }

  /* Content Views */
  .view-tab {
    flex: 1;
    display: none;
    flex-direction: column;
    overflow-y: auto;
    position: relative;
  }
  .view-tab.active { display: flex; }

  /* Messages Container */
  #messages-container {
    flex: 1;
    overflow-y: auto;
    padding: 32px;
    display: flex;
    flex-direction: column;
    gap: 24px;
    scroll-behavior: smooth;
  }

  /* Hero Welcome State */
  .hero-welcome {
    max-width: 800px;
    margin: 30px auto;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 24px;
    animation: fadeIn 0.4s ease-out;
  }
  @keyframes fadeIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }

  .hero-avatar {
    width: 68px;
    height: 68px;
    border-radius: 22px;
    background: linear-gradient(135deg, var(--primary), var(--secondary));
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 32px;
    box-shadow: 0 0 35px var(--primary-glow);
    position: relative;
  }
  .hero-avatar::after {
    content: '';
    position: absolute;
    inset: -3px;
    border-radius: 25px;
    background: linear-gradient(135deg, rgba(255,255,255,0.4), transparent);
    pointer-events: none;
  }

  .hero-title {
    font-size: 26px;
    font-weight: 800;
    letter-spacing: -0.6px;
    background: linear-gradient(180deg, #fff 0%, #cbd5e1 100%);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
  }
  .hero-desc { font-size: 13.5px; color: var(--text-muted); max-width: 560px; line-height: 1.6; }

  .capability-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    width: 100%;
    text-align: left;
  }

  .cap-card {
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 16px;
    cursor: pointer;
    transition: all 0.2s ease;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .cap-card:hover {
    background: var(--bg-card-hover);
    border-color: var(--primary);
    transform: translateY(-2px);
    box-shadow: 0 10px 25px -5px rgba(0,0,0,0.5), 0 0 15px var(--primary-glow);
  }
  .cap-header { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 13.5px; color: var(--text-main); }
  .cap-desc { font-size: 12px; color: var(--text-muted); line-height: 1.5; }

  /* Chat Messages */
  .msg-row {
    display: flex;
    gap: 16px;
    max-width: 900px;
    width: 100%;
    margin: 0 auto;
    animation: fadeIn 0.25s ease-out;
  }
  .msg-row.user { flex-direction: row-reverse; }
  .msg-avatar-badge {
    width: 36px;
    height: 36px;
    border-radius: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 14px;
    font-weight: 700;
    flex-shrink: 0;
    box-shadow: 0 2px 8px rgba(0,0,0,0.3);
  }
  .msg-row.user .msg-avatar-badge { background: linear-gradient(135deg, #3b82f6, #2563eb); color: #fff; }
  .msg-row.assistant .msg-avatar-badge { background: linear-gradient(135deg, var(--primary), var(--secondary)); color: #fff; box-shadow: 0 0 15px var(--primary-glow); }
  .msg-body-wrap { display: flex; flex-direction: column; gap: 8px; max-width: 82%; }
  .msg-bubble {
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 16px 20px;
    font-size: 14px;
    line-height: 1.65;
    color: var(--text-main);
    word-break: break-word;
    box-shadow: 0 4px 12px rgba(0,0,0,0.2);
  }
  .msg-row.user .msg-bubble { background: linear-gradient(135deg, #1d4ed8, #2563eb); border-color: transparent; color: #fff; }
  .msg-bubble p { margin-bottom: 10px; }
  .msg-bubble p:last-child { margin-bottom: 0; }
  .msg-bubble strong { color: #fff; font-weight: 600; }
  .msg-bubble ul, .msg-bubble ol { margin-left: 20px; margin-bottom: 10px; }
  .msg-bubble li { margin-bottom: 4px; }

  /* Tool Execution Card */
  .tool-execution-card {
    background: #090d16;
    border: 1px solid rgba(59, 130, 246, 0.25);
    border-radius: 10px;
    padding: 10px 14px;
    font-size: 12px;
    margin-top: 4px;
  }
  .tool-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    color: #93c5fd;
    font-weight: 600;
    font-family: 'JetBrains Mono', monospace;
    cursor: pointer;
  }
  .tool-output {
    margin-top: 8px;
    padding: 8px 10px;
    background: #05070a;
    border-radius: 6px;
    font-family: 'JetBrains Mono', monospace;
    font-size: 11px;
    color: var(--text-muted);
    max-height: 180px;
    overflow-y: auto;
    white-space: pre-wrap;
    border: 1px solid rgba(255,255,255,0.05);
  }

  .thinking-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 14px;
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 10px;
    font-size: 12px;
    color: var(--text-muted);
    font-family: 'JetBrains Mono', monospace;
    max-width: 320px;
    margin: 0 auto;
  }
  .spinner-pulse {
    width: 14px;
    height: 14px;
    border: 2px solid var(--primary);
    border-top-color: transparent;
    border-radius: 50%;
    animation: spin 0.6s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }

  /* Composer Section */
  .composer-wrapper {
    padding: 18px 32px 22px;
    background: linear-gradient(180deg, transparent 0%, rgba(6, 8, 13, 0.95) 40%);
    position: relative;
    z-index: 10;
  }
  .composer-box {
    max-width: 900px;
    margin: 0 auto;
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 12px 16px;
    box-shadow: 0 15px 35px -5px rgba(0,0,0,0.6);
    transition: all 0.2s ease;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .composer-box:focus-within {
    border-color: var(--primary);
    box-shadow: 0 15px 35px -5px rgba(0,0,0,0.6), 0 0 20px var(--primary-glow);
  }
  .composer-input {
    width: 100%;
    background: transparent;
    border: none;
    outline: none;
    color: var(--text-main);
    font-family: inherit;
    font-size: 14px;
    line-height: 1.5;
    resize: none;
    max-height: 160px;
    min-height: 24px;
  }
  .composer-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-top: 1px solid rgba(255,255,255,0.05);
    padding-top: 8px;
  }
  .prompt-chips { display: flex; gap: 6px; overflow-x: auto; }
  .chip {
    padding: 4px 8px;
    background: rgba(255,255,255,0.04);
    border: 1px solid var(--border);
    border-radius: 6px;
    font-size: 11px;
    color: var(--text-muted);
    cursor: pointer;
    transition: all 0.15s;
    white-space: nowrap;
  }
  .chip:hover { background: var(--bg-card-hover); color: #fff; border-color: var(--primary); }
  .send-btn {
    background: var(--primary);
    color: #fff;
    border: none;
    border-radius: 10px;
    padding: 8px 16px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 6px;
    transition: all 0.15s;
    box-shadow: 0 4px 12px var(--primary-glow);
  }
  .send-btn:hover { background: var(--primary-hover); }

  /* Skills & Schedules Views */
  .grid-view-container {
    padding: 32px;
    max-width: 1100px;
    margin: 0 auto;
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 24px;
  }
  .view-header-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .view-title-wrap h2 { font-size: 20px; font-weight: 700; }
  .view-title-wrap p { font-size: 13px; color: var(--text-muted); margin-top: 4px; }
  .cards-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
    gap: 16px;
  }
  .entity-card {
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 20px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    transition: all 0.15s;
  }
  .entity-card:hover { border-color: var(--primary); background: var(--bg-card-hover); }
  .entity-card-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
  }
  .entity-card-title { font-weight: 700; font-size: 15px; color: #fff; }
  .badge {
    font-size: 10px;
    font-family: 'JetBrains Mono', monospace;
    padding: 3px 8px;
    border-radius: 999px;
    font-weight: 700;
  }
  .badge.green { background: rgba(16, 185, 129, 0.15); color: var(--accent-green); border: 1px solid rgba(16, 185, 129, 0.3); }
  .badge.blue { background: rgba(59, 130, 246, 0.15); color: #93c5fd; border: 1px solid rgba(59, 130, 246, 0.3); }
  .entity-desc { font-size: 13px; color: var(--text-muted); line-height: 1.5; }
  .entity-instructions {
    background: #080b12;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 10px;
    font-family: 'JetBrains Mono', monospace;
    font-size: 11px;
    color: #cbd5e1;
    max-height: 120px;
    overflow-y: auto;
    white-space: pre-wrap;
  }
  .card-action-bar { display: flex; gap: 8px; margin-top: auto; }
  .card-btn {
    flex: 1;
    padding: 6px 10px;
    background: #141c2c;
    border: 1px solid var(--border);
    border-radius: 6px;
    color: var(--text-main);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s;
  }
  .card-btn:hover { background: var(--primary); border-color: var(--primary); }
</style>
</head>
<body>

<div class="ambient-bg"></div>

<!-- Sidebar -->
<div id="sidebar">
  <div class="brand">
    <div class="brand-logo">S</div>
    <div class="brand-info">
      <h1>Edge Agent // Hermes <span class="live-tag">Edge DO</span></h1>
      <p>Autonomous Executive Suite</p>
    </div>
  </div>

  <div class="nav-tabs">
    <button class="nav-btn active" onclick="switchTab('chat')"><svg viewBox="0 0 24 24"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1L3 20l1.1-4.3A8.5 8.5 0 1 1 21 11.5z"/></svg>Chat</button>
    <button class="nav-btn" onclick="switchTab('soul')"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c1.5-3.5 4-5 7-5s5.5 1.5 7 5"/></svg>Persona</button>
    <button class="nav-btn" onclick="switchTab('skills')"><svg viewBox="0 0 24 24"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M8 7.5l2.5 7M16 7.5l-2.5 7M8.5 6h7"/></svg>Skills</button>
    <button class="nav-btn" onclick="switchTab('cron')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>Automatizări</button>
    <button class="nav-btn" onclick="switchTab('pairing')"><svg viewBox="0 0 24 24"><path d="M5 4h4l2 5-2.5 1.5a12 12 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/></svg>WhatsApp</button>
    <button class="nav-btn" onclick="switchTab('channels')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.3 3.8 5.2 3.8 8.5s-1.3 6.2-3.8 8.5c-2.5-2.3-3.8-5.2-3.8-8.5s1.3-6.2 3.8-8.5z"/></svg>Canale</button>
    <button class="nav-btn" onclick="switchTab('control')"><svg viewBox="0 0 24 24"><path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6l7-3z"/><path d="M9 12l2 2 4-4"/></svg>Control</button>
    <button class="nav-btn" onclick="switchTab('telemetry')"><svg viewBox="0 0 24 24"><path d="M3 12h4l3 7 4-14 3 7h4"/></svg>Sistem</button>
  </div>

  <div class="sidebar-content">
    <div>
      <div class="sidebar-section-title">Session Target</div>
      <div class="session-card">
        <div class="session-input-wrap">
          <input id="agentId" class="session-input" value="default-agent" placeholder="Session ID">
          <button class="session-btn" id="connectBtn" onclick="switchSession()">Switch</button>
        </div>
      </div>
    </div>

    <div>
      <div class="sidebar-section-title">System Mesh Telemetry</div>
      <div class="telemetry-list">
        <div class="telemetry-item">
          <span class="telemetry-label"><span class="dot green"></span>Matrix Bridge</span>
          <span class="telemetry-val" style="color: var(--accent-green);">@agent</span>
        </div>
        <div class="telemetry-item">
          <span class="telemetry-label"><span class="dot blue"></span>Mailbox Routing</span>
          <span class="telemetry-val" style="color: #93c5fd;">mail.example.com</span>
        </div>
        <div class="telemetry-item">
          <span class="telemetry-label"><span class="dot green"></span>PMTool Suite</span>
          <span class="telemetry-val" style="color: var(--accent-green);">pm.example.com</span>
        </div>
        <div class="telemetry-item">
          <span class="telemetry-label"><span class="dot blue"></span>Inference Engine</span>
          <span class="telemetry-val" style="color: #c084fc;">DeepSeek V4</span>
        </div>
      </div>
    </div>
  </div>

  <div class="sidebar-footer">
    <div class="user-badge">
      <div class="user-avatar" id="userInitial">U</div>
      <span id="userEmailDisplay" style="font-weight: 500;">Secured User</span>
    </div>
    <a href="/auth/logout" class="logout-btn" title="Deconectare">Ieșire</a>
  </div>
</div>

<!-- Main Area -->
<div id="main">
  <div class="top-header">
    <div class="header-agent-meta">
      <span class="header-agent-title" id="pageHeaderTitle">Terminal & Execution Workspace</span>
      <div class="model-pill">
        <span>DeepSeek-V4-Flash</span>
      </div>
    </div>
    <div class="header-actions">
      <button class="header-btn" onclick="clearMessages()">Șterge Istoric</button>
    </div>
  </div>

  <!-- Tab 1: Chat -->
  <div id="tab-chat" class="view-tab active">
    <div id="messages-container">
      <div id="heroState" class="hero-welcome">
        <div class="hero-avatar">S</div>
        <div>
          <h2 class="hero-title">Edge Agent // Hermes Autonomous Agent</h2>
          <p class="hero-desc">Asistentul tău executiv autonom cu Closed Learning Loop, execuție paralelă prin subagenți, monitorizare inbox și management de sarcini în PMTool.</p>
        </div>

        <div class="capability-grid">
          <div class="cap-card" onclick="sendPrompt('Ce e-mailuri noi avem în inbox pe mail.example.com?')">
            <div class="cap-header">Mailbox</div>
            <div class="cap-desc">Verifică inbox-ul, analizează mesaje primite și trimite email-uri de suport direct de pe pm@example.com.</div>
          </div>
          <div class="cap-card" onclick="sendPrompt('Listează task-urile active din PMTool (ws_main) și statusul lor')">
            <div class="cap-header">PMTool</div>
            <div class="cap-desc">Listează sprinturi, caută tichete deschise și creează task-uri noi în workspace-ul echipei.</div>
          </div>
          <div class="cap-card" onclick="sendPrompt('Listează toate skill-urile tale înregistrate și descrierea lor')">
            <div class="cap-header">Learning Loop</div>
            <div class="cap-desc">Creează, învață și își optimizează automat abilitățile stocate în SQLite & Vectorize.</div>
          </div>
          <div class="cap-card" onclick="sendPrompt('Rulează o verificare completă a sistemelor Edge Agent și a automatizărilor')">
            <div class="cap-header">Automatizări</div>
            <div class="cap-desc">Cron jobs în limbaj natural și alarme independente executate pe Cloudflare.</div>
          </div>
        </div>
      </div>

      <div id="messagesList" style="display: flex; flex-direction: column; gap: 20px;"></div>
      <div id="thinkingIndicator" style="display: none;" class="thinking-row">
        <div class="spinner-pulse"></div>
        <span>Edge Agent execută raționamentul...</span>
      </div>
    </div>

    <div class="composer-wrapper">
      <div class="composer-box">
        <textarea id="msgInput" class="composer-input" rows="1" placeholder="Scrie o instrucțiune pentru Edge Agent (ex: verifică inbox-ul, creează un task, învață un skill)..."></textarea>
        <div class="composer-toolbar">
          <div class="prompt-chips">
            <span class="chip" onclick="sendPrompt('Verifică inbox-ul')">Inbox</span>
            <span class="chip" onclick="sendPrompt('Task-uri PMTool')">PMTool</span>
            <span class="chip" onclick="sendPrompt('Listează skill-urile tale')">Skills</span>
            <span class="chip" onclick="sendPrompt('Listează task-urile programate')">Cron</span>
          </div>
          <button id="sendBtn" class="send-btn" onclick="handleSend()">
            <span>Execută</span>
            <span>↵</span>
          </button>
        </div>
      </div>
    </div>
  </div>

  <!-- Tab: SOUL.md Persona Directives -->
  <div id="tab-soul" class="view-tab">
    <div class="grid-view-container">
      <div class="view-header-bar">
        <div class="view-title-wrap">
          <h2>Persona & SOUL.md</h2>
          <p>Definește identitatea, stilul executiv, principiile de lucru și regulile de comportament ale agentului. Modificările se aplică instant fără restart.</p>
        </div>
        <div style="display:flex; gap:8px;">
          <button class="header-btn" onclick="loadSoul()">Reîncarcă</button>
          <button class="send-btn" onclick="saveSoul()">Salvează SOUL.md</button>
        </div>
      </div>
      <div class="entity-card" style="padding:0; overflow:hidden; border-color: rgba(99,102,241,0.25);">
        <textarea id="soulEditor" style="width:100%; height:540px; background:#070a10; color:#f1f5f9; border:none; padding:20px; font-family:'JetBrains Mono',monospace; font-size:13px; line-height:1.6; outline:none; resize:vertical;" placeholder="Se încarcă SOUL.md..."></textarea>
      </div>
    </div>
  </div>

  <!-- Tab 2: Skills Registry -->
  <div id="tab-skills" class="view-tab">
    <div class="grid-view-container">
      <div class="view-header-bar">
        <div class="view-title-wrap">
          <h2>Skills</h2>
          <p>Abilități autonome create, învățate și optimizate de agent prin Closed Learning Loop.</p>
        </div>
        <button class="header-btn" onclick="promptCreateSkill()">+ Skill Nou</button>
      </div>
      <div id="skillsGrid" class="cards-grid">
        <!-- Rendered via JS -->
      </div>
    </div>
  </div>

  <!-- Tab 3: Automations (Cron) -->
  <div id="tab-cron" class="view-tab">
    <div class="grid-view-container">
      <div class="view-header-bar">
        <div class="view-title-wrap">
          <h2>Automatizări</h2>
          <p>Sarcini recurente executate automat de Cloudflare Alarms în fundal.</p>
        </div>
        <button class="header-btn" onclick="promptCreateSchedule()">+ Automatizare</button>
      </div>
      <div id="cronGrid" class="cards-grid">
        <!-- Rendered via JS -->
      </div>
    </div>
  </div>

  <!-- Tab 4: Universal Gateway -->
  <div id="tab-channels" class="view-tab">
    <div class="grid-view-container">
      <div class="view-title-wrap">
        <h2>Canale</h2>
        <p>Canale de comunicare și integrări conectate în rețeaua mesh Edge Agent.</p>
      </div>
      <div class="cards-grid">
        <div class="entity-card">
          <div class="entity-card-header">
            <span class="entity-card-title">Matrix</span>
            <span class="badge green">CONNECTED</span>
          </div>
          <div class="entity-desc">Bot Matrix conectat pe <code>@agent:matrix.example.com</code>. Răspunde automat la mesaje și mențiuni în camerele de discuții.</div>
          <div class="card-action-bar">
            <a href="https://chat.example.com" target="_blank" class="card-btn" style="text-align:center; text-decoration:none;">Deschide Cinny</a>
          </div>
        </div>

        <div class="entity-card">
          <div class="entity-card-header">
            <span class="entity-card-title">Mailbox</span>
            <span class="badge blue">ONLINE</span>
          </div>
          <div class="entity-desc">Serviciul de mail Cloudflare D1 pe <code>mail.example.com</code>. Permite trimiterea și citirea automată a email-urilor de pe <code>pm@example.com</code>.</div>
          <div class="card-action-bar">
            <a href="https://mail.example.com" target="_blank" class="card-btn" style="text-align:center; text-decoration:none;">Deschide Webmail</a>
          </div>
        </div>

        <div class="entity-card">
          <div class="entity-card-header">
            <span class="entity-card-title">WhatsApp</span>
            <span class="badge green">GATEWAY READY</span>
          </div>
          <div class="entity-desc">Webhook dedicat la <code>https://agent.example.com/webhook/whatsapp</code>. Permite recepționarea și trimiterea automată de mesaje WhatsApp prin Meta Graph API.</div>
          <div class="card-action-bar">
            <button class="card-btn" onclick="sendPrompt('Trimite un mesaj de test pe WhatsApp')">Test WhatsApp</button>
          </div>
        </div>

        <div class="entity-card">
          <div class="entity-card-header">
            <span class="entity-card-title">PMTool</span>
            <span class="badge green">LINKED</span>
          </div>
          <div class="entity-desc">Sistemul de tichete și management de proiecte de pe <code>pm.example.com</code>. Sincronizează task-uri și sprinturi în workspace-ul <code>ws_main</code>.</div>
          <div class="card-action-bar">
            <a href="https://pm.example.com" target="_blank" class="card-btn" style="text-align:center; text-decoration:none;">Deschide PMTool</a>
          </div>
        </div>

        <div class="entity-card">
          <div class="entity-card-header">
            <span class="entity-card-title">Inference</span>
            <span class="badge blue">ACTIVE</span>
          </div>
          <div class="entity-desc">DeepSeek V4 + Cloudflare Vectorize (384d). Memorie semantică persistentă pe termen lung stocată în SQLite Durable Object.</div>
          <div class="card-action-bar">
            <button class="card-btn" onclick="sendPrompt('Verifică memoria semantică')">Testează Memoria</button>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- Tab 5: Pairing & Access Management (Hermes Pattern) -->
  <div id="tab-pairing" class="view-tab">
    <div class="grid-view-container">
      <div class="view-title-wrap">
        <h2>WhatsApp & Acces</h2>
        <p>Aprobare acces pentru utilizatori noi de WhatsApp/Telegram și configurare runtime Meta Cloud API.</p>
      </div>

      <!-- Section A: Pending Pairing Codes -->
      <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:12px; padding:20px; display:flex; flex-direction:column; gap:16px;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <h3 style="font-size:16px; font-weight:700; color:#fff;">⏳ Cereri de Împerechere în Așteptare (Pending Codes)</h3>
          <button class="card-btn" onclick="loadPairings()">Reîmprospătează</button>
        </div>
        <div id="pendingPairingsGrid" class="cards-grid">
          <!-- Rendered via JS -->
        </div>
      </div>

      <!-- Section B: Approved Users Directory -->
      <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:12px; padding:20px; display:flex; flex-direction:column; gap:16px;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <h3 style="font-size:16px; font-weight:700; color:#fff;">Utilizatori autorizați</h3>
          <button class="card-btn" onclick="loadApprovedUsers()">Reîmprospătează</button>
        </div>
        <div id="approvedUsersGrid" class="cards-grid">
          <!-- Rendered via JS -->
        </div>
      </div>

      <!-- Section C: Interactive WhatsApp Cloud API Configuration -->
      <div style="background:var(--bg-card); border:1px solid var(--border); border-radius:12px; padding:20px; display:flex; flex-direction:column; gap:16px;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <h3 style="font-size:16px; font-weight:700; color:#fff;">Configurare WhatsApp</h3>
          <button class="card-btn" onclick="loadWhatsAppConfig()">Încarcă Valori Curente</button>
        </div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:16px;">
          <div>
            <label style="font-size:12px; color:var(--text-muted); display:block; margin-bottom:6px;">Meta Phone Number ID (15-18 cifre):</label>
            <input id="cfgPhoneId" class="session-input" style="width:100%; font-family:monospace;" placeholder="ex: 7794189252778687">
          </div>
          <div>
            <label style="font-size:12px; color:var(--text-muted); display:block; margin-bottom:6px;">Meta Access Token (Permanent EAA...):</label>
            <input id="cfgApiToken" class="session-input" style="width:100%; font-family:monospace;" placeholder="EAA...">
          </div>
          <div>
            <label style="font-size:12px; color:var(--text-muted); display:block; margin-bottom:6px;">Meta App Secret (32 hex, opțional pt HMAC):</label>
            <input id="cfgAppSecret" class="session-input" style="width:100%; font-family:monospace;" placeholder="ex: 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d">
          </div>
          <div>
            <label style="font-size:12px; color:var(--text-muted); display:block; margin-bottom:6px;">Webhook Verify Token:</label>
            <input id="cfgVerifyToken" class="session-input" style="width:100%; font-family:monospace;" placeholder="change-me-whatsapp-verify-token">
          </div>
          <div style="grid-column:1 / -1;">
            <label style="font-size:12px; color:var(--text-muted); display:block; margin-bottom:6px;">Numere Autorizate Manual (Separate prin virgulă):</label>
            <input id="cfgAllowedUsers" class="session-input" style="width:100%; font-family:monospace;" placeholder="+40712345678, +40798765432">
          </div>
        </div>
        <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:8px;">
          <button class="send-btn" onclick="saveWhatsAppConfig()">Salvează Configurația WhatsApp</button>
        </div>
      </div>
    </div>
  </div>

  <!-- Tab 6: System Telemetry -->
  <div id="tab-control" class="view-tab">
    <div class="grid-view-container">
      <div class="view-title-wrap">
        <h2>Control</h2>
        <p>Aprobări în așteptare, patchuri de self-rewrite, evaluări și jurnal de audit.</p>
      </div>
      <h3 style="font-size:16px; font-weight:700; color:#fff;">Aprobări în așteptare</h3>
      <div style="margin:8px 0 16px;"><button class="header-btn" onclick="loadControl()">Reîncarcă</button></div>
      <div id="approvalsGrid" class="cards-grid"></div>
      <h3 style="font-size:16px; font-weight:700; color:#fff; margin-top:24px;">Patchuri cod (self-rewrite)</h3>
      <div id="patchesGrid" class="cards-grid"></div>
      <h3 style="font-size:16px; font-weight:700; color:#fff; margin-top:24px;">Evaluări</h3>
      <div style="margin:8px 0 16px; display:flex; gap:8px;">
        <button class="header-btn" onclick="runEvalsAction()">Rulează evaluări</button>
        <button class="header-btn" onclick="tuneEvolutionAction()">Auto-tuning evoluție</button>
      </div>
      <div id="evalsResult" class="cards-grid"></div>
      <div id="evolutionInfo" class="cards-grid" style="margin-top:12px;"></div>
      <h3 style="font-size:16px; font-weight:700; color:#fff; margin-top:24px;">Audit recent</h3>
      <div id="auditGrid" class="cards-grid"></div>
    </div>
  </div>

  <div id="tab-telemetry" class="view-tab">
    <div class="grid-view-container">
      <div class="view-title-wrap">
        <h2>Sistem</h2>
        <p>Starea operațională și indicatorii de performanță la nivel de Durable Object.</p>
      </div>
      <div id="telemetryDetails" class="cards-grid">
        <!-- Rendered via JS -->
      </div>
    </div>
  </div>
</div>

<script>
  let currentTab = 'chat';
  const messagesContainer = document.getElementById('messages-container');
  const messagesList = document.getElementById('messagesList');
  const heroState = document.getElementById('heroState');
  const thinkingIndicator = document.getElementById('thinkingIndicator');
  const msgInput = document.getElementById('msgInput');
  const agentEl = document.getElementById('agentId');
  const pageHeaderTitle = document.getElementById('pageHeaderTitle');

  function switchTab(tabId) {
    currentTab = tabId;
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.view-tab').forEach(t => t.classList.remove('active'));

    const activeBtn = Array.from(document.querySelectorAll('.nav-btn')).find(b => b.getAttribute('onclick').includes(tabId));
    if (activeBtn) activeBtn.classList.add('active');

    const tabEl = document.getElementById('tab-' + tabId);
    if (tabEl) tabEl.classList.add('active');

    if (tabId === 'chat') pageHeaderTitle.textContent = 'Chat';
    if (tabId === 'soul') { pageHeaderTitle.textContent = 'Persona'; loadSoul(); }
    if (tabId === 'skills') { pageHeaderTitle.textContent = 'Skills'; loadSkills(); }
    if (tabId === 'cron') { pageHeaderTitle.textContent = 'Automatizări'; loadSchedules(); }
    if (tabId === 'pairing') { pageHeaderTitle.textContent = 'WhatsApp'; loadPairings(); loadApprovedUsers(); loadWhatsAppConfig(); }
    if (tabId === 'channels') pageHeaderTitle.textContent = 'Canale';
    if (tabId === 'control') { pageHeaderTitle.textContent = 'Control'; loadControl(); }
    if (tabId === 'telemetry') { pageHeaderTitle.textContent = 'Sistem'; loadTelemetry(); }
  }

  async function loadSoul() {
    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');
    const editor = document.getElementById('soulEditor');
    editor.value = 'Se încarcă SOUL.md...';
    try {
      const res = await fetch('/agent/' + sessionId + '/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'soul_get' })
      });
      const data = await res.json();
      editor.value = data.soul || '';
    } catch (e) {
      editor.value = 'Eroare la încărcarea SOUL.md: ' + e.message;
    }
  }

  async function saveSoul() {
    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');
    const editor = document.getElementById('soulEditor');
    const content = editor.value;
    try {
      const res = await fetch('/agent/' + sessionId + '/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'soul_set', args: { content: content } })
      });
      const data = await res.json();
      if (data.ok) {
        alert('SOUL.md salvat. Noua personalitate este activă.');
      } else {
        alert('Eroare: ' + (data.error || 'Nu s-a putut salva.'));
      }
    } catch (e) {
      alert('Eroare rețea la salvare: ' + e.message);
    }
  }

  function formatMarkdown(text) {
    if (!text) return '';
    let escaped = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    escaped = escaped.replace(/\\*\\*([^\\*]+)\\*\\*/g, '<strong>$1</strong>');
    escaped = escaped.replace(/\\*([^\\*]+)\\*/g, '<em>$1</em>');
    escaped = escaped.replace(/^\\s*[-*]\\s+(.+)$/gm, '<li>$1</li>');
    escaped = escaped.replace(/(<li>.*<\\/li>)/s, '<ul>$1</ul>');
    escaped = escaped.replace(/\\n\\n+/g, '</p><p>');
    escaped = escaped.replace(/\\n/g, '<br>');

    return '<p>' + escaped + '</p>';
  }

  function appendUserMessage(text) {
    heroState.style.display = 'none';
    const row = document.createElement('div');
    row.className = 'msg-row user';
    row.innerHTML = '<div class="msg-avatar-badge">U</div><div class="msg-body-wrap"><div class="msg-bubble">' + escapeHtml(text) + '</div></div>';
    messagesList.appendChild(row);
    scrollToBottom();
  }

  function appendAssistantMessage(text) {
    heroState.style.display = 'none';
    const row = document.createElement('div');
    row.className = 'msg-row assistant';
    row.innerHTML = '<div class="msg-avatar-badge">S</div><div class="msg-body-wrap"><div class="msg-bubble">' + formatMarkdown(text || '') + '</div></div>';
    messagesList.appendChild(row);
    scrollToBottom();
    return row.querySelector('.msg-bubble');
  }

  function toggleToolOutput(el) {
    const out = el.nextElementSibling;
    if (out) out.style.display = out.style.display === 'none' ? 'block' : 'none';
  }

  function appendToolCard(name, result) {
    const lastRow = messagesList.querySelector('.msg-row.assistant:last-child .msg-body-wrap');
    const card = document.createElement('div');
    card.className = 'tool-execution-card';
    const outputText = typeof result === 'object' ? JSON.stringify(result, null, 2) : String(result);
    card.innerHTML = '<div class="tool-header" onclick="toggleToolOutput(this)"><span>▸ ' + escapeHtml(name) + '</span><span>▼</span></div><div class="tool-output">' + escapeHtml(outputText) + '</div>';
    if (lastRow) {
      lastRow.insertBefore(card, lastRow.firstChild);
    } else {
      const bubble = appendAssistantMessage('');
      bubble.parentElement.insertBefore(card, bubble);
    }
    scrollToBottom();
  }

  function scrollToBottom() {
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
  }

  function escapeHtml(s) {
    if (!s) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function clearMessages() {
    messagesList.innerHTML = '';
    heroState.style.display = 'flex';
  }

  async function handleSend() {
    const text = msgInput.value.trim();
    if (!text) return;

    if (currentTab !== 'chat') switchTab('chat');

    appendUserMessage(text);
    msgInput.value = '';
    msgInput.style.height = 'auto';
    thinkingIndicator.style.display = 'flex';
    scrollToBottom();

    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');

    try {
      const res = await fetch('/agent/' + sessionId + '/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: text })
      });

      const data = await res.json();
      thinkingIndicator.style.display = 'none';

      if (!res.ok) {
        appendAssistantMessage('Eroare: ' + (data.error || 'Nu am putut procesa cererea.'));
        return;
      }

      if (data.toolCalls && Array.isArray(data.toolCalls)) {
        data.toolCalls.forEach(function(tc) {
          appendToolCard(tc.name, tc.content);
        });
      }

      appendAssistantMessage(data.reply);
    } catch (err) {
      thinkingIndicator.style.display = 'none';
      appendAssistantMessage('Eroare de conexiune. Reîncercă.');
    }
  }

  function sendPrompt(text) {
    switchTab('chat');
    msgInput.value = text;
    handleSend();
  }

  function switchSession() {
    clearMessages();
    appendAssistantMessage('Comutat pe sesiunea: **' + agentEl.value + '**. Cu ce te pot ajuta?');
  }

  // Skills Manager
  async function loadSkills() {
    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');
    const container = document.getElementById('skillsGrid');
    container.innerHTML = '<div style="color:var(--text-muted);">Se încarcă abilitățile...</div>';

    try {
      const res = await fetch('/agent/' + sessionId + '/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'skills_list' })
      });
      const skills = await res.json();
      container.innerHTML = '';
      if (!Array.isArray(skills) || skills.length === 0) {
        container.innerHTML = '<div style="color:var(--text-muted);">Niciun skill înregistrat.</div>';
        return;
      }
      skills.forEach(function(s) {
        const card = document.createElement('div');
        card.className = 'entity-card';
        card.innerHTML = '<div class="entity-card-header"><span class="entity-card-title">' + escapeHtml(s.name) + '</span><span class="badge blue">Used ' + s.usage_count + 'x</span></div><div class="entity-desc">' + escapeHtml(s.description) + '</div><div class="entity-instructions">' + escapeHtml(s.instructions) + '</div><div class="card-action-bar"><button class="card-btn" onclick="sendPrompt(\\'Rulează skill-ul ' + escapeHtml(s.name) + '\\')">Execută Skill</button><button class="card-btn" style="color:#f87171; border-color:rgba(248,113,113,0.3);" onclick="deleteSkill(\\'' + escapeHtml(s.name) + '\\')">Șterge</button></div>';
        container.appendChild(card);
      });
    } catch {
      container.innerHTML = '<div style="color:#f87171;">Eroare la încărcarea abilităților.</div>';
    }
  }

  async function promptCreateSkill() {
    const name = prompt('Nume skill (ex: summarize_pm_sprint):');
    if (!name) return;
    const desc = prompt('Descriere ce face acest skill:');
    if (!desc) return;
    const instructions = prompt('Instrucțiuni pas cu pas:');
    if (!instructions) return;

    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');
    await fetch('/agent/' + sessionId + '/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        method: 'skills_create',
        args: { name: name, description: desc, instructions: instructions }
      })
    });
    loadSkills();
  }

  async function deleteSkill(name) {
    if (!confirm('Sigur dorești să ștergi skill-ul ' + name + '?')) return;
    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');
    await fetch('/agent/' + sessionId + '/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'skills_delete', args: { name: name } })
    });
    loadSkills();
  }

  // Schedules Manager
  async function loadSchedules() {
    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');
    const container = document.getElementById('cronGrid');
    container.innerHTML = '<div style="color:var(--text-muted);">Se încarcă automatizările...</div>';

    try {
      const res = await fetch('/agent/' + sessionId + '/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'schedules_list' })
      });
      const schedules = await res.json();
      container.innerHTML = '';
      if (!Array.isArray(schedules) || schedules.length === 0) {
        container.innerHTML = '<div style="color:var(--text-muted);">Nicio automatizare programată.</div>';
        return;
      }
      schedules.forEach(function(sc) {
        const card = document.createElement('div');
        card.className = 'entity-card';
        const statusBadge = sc.enabled ? '<span class="badge green">ACTIVE</span>' : '<span class="badge" style="background:#334155; color:#94a3b8;">PAUSED</span>';
        card.innerHTML = '<div class="entity-card-header"><span class="entity-card-title">La fiecare ' + sc.interval_minutes + ' min</span>' + statusBadge + '</div><div class="entity-desc"><strong>Prompt:</strong> ' + escapeHtml(sc.prompt) + '</div><div style="font-size:12px; color:var(--text-dim);">Canal: ' + sc.target_channel + ' | Următoarea rulare: ' + new Date(sc.next_run).toLocaleTimeString() + '</div><div class="card-action-bar"><button class="card-btn" onclick="toggleSchedule(\\'' + sc.id + '\\', ' + (!sc.enabled) + ')">' + (sc.enabled ? 'Pauză' : 'Activează') + '</button><button class="card-btn" style="color:#f87171; border-color:rgba(248,113,113,0.3);" onclick="deleteSchedule(\\'' + sc.id + '\\')">Șterge</button></div>';
        container.appendChild(card);
      });
    } catch {
      container.innerHTML = '<div style="color:#f87171;">Eroare la încărcarea automatizărilor.</div>';
    }
  }

  async function promptCreateSchedule() {
    const promptText = prompt('Instrucțiunea/Prompt-ul ce va fi rulat automat de agent:');
    if (!promptText) return;
    const intervalStr = prompt('Interval în minute (ex: 60 pentru orar, 1440 pentru zilnic):', '60');
    const interval = parseInt(intervalStr, 10) || 60;
    const channel = prompt('Canal de trimitere (web, email, matrix, whatsapp):', 'web') || 'web';
    let recipient = '';
    if (channel === 'email') recipient = prompt('Adresă de e-mail destinație:') || '';
    if (channel === 'whatsapp') recipient = prompt('Număr WhatsApp destinație (+407xxxxxxx):') || '';
    if (channel === 'matrix') recipient = prompt('ID Cameră Matrix (!room:matrix.example.com):') || '';

    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');
    await fetch('/agent/' + sessionId + '/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        method: 'schedules_create',
        args: { prompt: promptText, interval_minutes: interval, target_channel: channel, recipient: recipient }
      })
    });
    loadSchedules();
  }

  async function toggleSchedule(id, enabled) {
    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');
    await fetch('/agent/' + sessionId + '/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'schedules_toggle', args: { id: id, enabled: enabled } })
    });
    loadSchedules();
  }

  async function deleteSchedule(id) {
    if (!confirm('Sigur dorești să ștergi această automatizare?')) return;
    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');
    await fetch('/agent/' + sessionId + '/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'schedules_delete', args: { id: id } })
    });
    loadSchedules();
  }

  // Telemetry Manager
  async function loadTelemetry() {
    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');
    const container = document.getElementById('telemetryDetails');
    container.innerHTML = '<div style="color:var(--text-muted);">Se încarcă datele...</div>';

    try {
      const res = await fetch('/agent/' + sessionId + '/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'status' })
      });
      const st = await res.json();
      container.innerHTML = '<div class="entity-card"><div class="entity-card-header"><span class="entity-card-title">Durable Object Brain</span><span class="badge green">LIVE</span></div><div class="entity-desc">ID Sesiune: <code>' + escapeHtml(st.agentId || 'default-agent') + '</code><br>Provider: <code>' + escapeHtml(st.provider || 'deepseek') + '</code><br>Mesaje în SQLite: <strong>' + (st.messageCount || 0) + '</strong><br>Amintiri semantice: <strong>' + (st.memoryCount || 0) + '</strong></div></div><div class="entity-card"><div class="entity-card-header"><span class="entity-card-title">Skills & Learning</span><span class="badge blue">ACTIVE</span></div><div class="entity-desc">Skill-uri înregistrate: <strong>' + (st.skillCount || 0) + '</strong><br>Automatizări Cron: <strong>' + (st.scheduleCount || 0) + '</strong><br>Ultima activitate: ' + (st.lastActivity ? new Date(st.lastActivity).toLocaleTimeString() : 'N/A') + '</div></div>';
    } catch {
      container.innerHTML = '<div style="color:#f87171;">Eroare la încărcarea telemetriei.</div>';
    }
  }

  // Pairing & WhatsApp Manager (Hermes Protocol)
  async function loadPairings() {
    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');
    const container = document.getElementById('pendingPairingsGrid');
    if (!container) return;
    container.innerHTML = '<div style="color:var(--text-muted);">Se încarcă cererile de împerechere...</div>';

    try {
      const res = await fetch('/agent/' + sessionId + '/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'pairing_list', args: {} })
      });
      const list = await res.json();
      container.innerHTML = '';
      if (!Array.isArray(list) || list.length === 0) {
        container.innerHTML = '<div style="color:var(--text-muted);">Nicio cerere în așteptare. Când un număr nou scrie pe WhatsApp, codul va apărea automat aici.</div>';
        return;
      }
      list.forEach(function(p) {
        const card = document.createElement('div');
        card.className = 'entity-card';
        card.innerHTML = '<div class="entity-card-header"><span class="entity-card-title">' + escapeHtml(p.sender_name || 'Utilizator') + ' (+' + p.sender_id + ')</span><span class="badge blue">' + p.platform.toUpperCase() + '</span></div><div class="entity-desc">Cod de împerechere: <code style="font-size:14px; font-weight:700; color:#93c5fd;">' + p.code + '</code><br>Expiră în: ' + p.expires_in_minutes + ' minute</div><div class="card-action-bar"><button class="card-btn" style="background:var(--accent-green); border-color:var(--accent-green); color:#fff;" onclick="approvePairingCodeAction(\\'' + p.code + '\\')">Aprobă Acces</button></div>';
        container.appendChild(card);
      });
    } catch {
      container.innerHTML = '<div style="color:#f87171;">Eroare la încărcarea cererilor de împerechere.</div>';
    }
  }

  async function approvePairingCodeAction(code) {
    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');
    const res = await fetch('/agent/' + sessionId + '/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'pairing_approve', args: { code: code } })
    });
    const data = await res.json();
    if (data.success) {
      alert('Utilizatorul a fost autorizat cu succes!');
      loadPairings();
      loadApprovedUsers();
    } else {
      alert('Eroare la aprobare: ' + (data.error || 'Necunoscută'));
    }
  }

  async function loadApprovedUsers() {
    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');
    const container = document.getElementById('approvedUsersGrid');
    if (!container) return;
    container.innerHTML = '<div style="color:var(--text-muted);">Se încarcă utilizatorii autorizați...</div>';

    try {
      const res = await fetch('/agent/' + sessionId + '/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'approved_users_list', args: {} })
      });
      const list = await res.json();
      container.innerHTML = '';
      if (!Array.isArray(list) || list.length === 0) {
        container.innerHTML = '<div style="color:var(--text-muted);">Niciun utilizator autorizat dinamic încă.</div>';
        return;
      }
      list.forEach(function(u) {
        const card = document.createElement('div');
        card.className = 'entity-card';
        card.innerHTML = '<div class="entity-card-header"><span class="entity-card-title">' + escapeHtml(u.display_name || 'Utilizator') + ' (+' + u.user_id + ')</span><span class="badge green">' + u.platform.toUpperCase() + '</span></div><div class="entity-desc">Aprobat la: ' + new Date(u.approved_at).toLocaleString() + '</div><div class="card-action-bar"><button class="card-btn" style="color:#f87171; border-color:rgba(248,113,113,0.3);" onclick="revokeUserAction(\\'' + u.platform + '\\', \\'' + u.user_id + '\\')">Revocă Acces</button></div>';
        container.appendChild(card);
      });
    } catch {
      container.innerHTML = '<div style="color:#f87171;">Eroare la încărcarea listei de utilizatori.</div>';
    }
  }

  async function revokeUserAction(platform, userId) {
    if (!confirm('Sigur dorești să revoci accesul pentru +' + userId + '?')) return;
    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');
    await fetch('/agent/' + sessionId + '/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'approved_users_revoke', args: { platform: platform, user_id: userId } })
    });
    loadApprovedUsers();
  }

  async function loadWhatsAppConfig() {
    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');
    try {
      const res = await fetch('/agent/' + sessionId + '/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'whatsapp_config_get', args: {} })
      });
      const cfg = await res.json();
      if (cfg) {
        document.getElementById('cfgPhoneId').value = cfg.phoneNumberId || '';
        document.getElementById('cfgApiToken').value = cfg.apiToken || '';
        document.getElementById('cfgAppSecret').value = cfg.appSecret || '';
        document.getElementById('cfgVerifyToken').value = cfg.verifyToken || '';
        document.getElementById('cfgAllowedUsers').value = cfg.allowedUsers || '';
      }
    } catch {}
  }

  async function saveWhatsAppConfig() {
    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');
    const phoneId = document.getElementById('cfgPhoneId').value.trim();
    const token = document.getElementById('cfgApiToken').value.trim();
    const appSecret = document.getElementById('cfgAppSecret').value.trim();
    const verifyToken = document.getElementById('cfgVerifyToken').value.trim();
    const allowed = document.getElementById('cfgAllowedUsers').value.trim();

    const res = await fetch('/agent/' + sessionId + '/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        method: 'whatsapp_config_set',
        args: {
          phone_number_id: phoneId,
          access_token: token,
          app_secret: appSecret,
          verify_token: verifyToken,
          allowed_users: allowed,
          dm_policy: 'allowlist'
        }
      })
    });
    const data = await res.json();
    if (data.ok) {
      alert('Configurația WhatsApp a fost salvată în runtime-ul persistent!');
    } else {
      alert('Eroare la salvare: ' + (data.error || 'Necunoscută'));
    }
  }

  async function rpcCall(method, args) {
    const sessionId = encodeURIComponent(agentEl.value.trim() || 'default-agent');
    const res = await fetch('/agent/' + sessionId + '/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method: method, args: args || {} })
    });
    return res.json();
  }

  async function loadControl() {
    await Promise.all([loadApprovals(), loadPatches(), loadEvolution(), loadAudit()]);
  }

  async function loadApprovals() {
    const container = document.getElementById('approvalsGrid');
    if (!container) return;
    container.innerHTML = '<div style="color:var(--text-muted);">Se încarcă...</div>';
    try {
      const list = await rpcCall('approvals_list');
      container.innerHTML = '';
      if (!Array.isArray(list) || list.length === 0) {
        container.innerHTML = '<div style="color:var(--text-muted);">Nicio aprobare în așteptare.</div>';
        return;
      }
      list.forEach(function(a) {
        const card = document.createElement('div');
        card.className = 'entity-card';
        card.innerHTML = '<div class="entity-card-header"><span class="entity-card-title">' + escapeHtml(a.toolName) + '</span><span class="badge blue">PENDING</span></div>'
          + '<div class="entity-desc">' + escapeHtml(a.reason || '') + '<br><code>' + escapeHtml(String(a.argsJson || '').slice(0, 300)) + '</code></div>'
          + '<div class="card-action-bar"><button class="card-btn" onclick="resolveApprovalAction(\\'' + a.id + '\\', true)">Aprobă și execută</button>'
          + '<button class="card-btn" style="color:#f87171; border-color:rgba(248,113,113,0.3);" onclick="resolveApprovalAction(\\'' + a.id + '\\', false)">Respinge</button></div>';
        container.appendChild(card);
      });
    } catch {
      container.innerHTML = '<div style="color:#f87171;">Eroare la încărcarea aprobărilor.</div>';
    }
  }

  async function resolveApprovalAction(id, approved) {
    if (approved && !confirm('Aprobarea execută automat tool-ul blocat. Continui?')) return;
    if (!approved && !confirm('Respingi definitiv această acțiune?')) return;
    const data = await rpcCall('approvals_resolve', { id: id, approved: approved });
    if (data.error) {
      alert('Eroare: ' + data.error);
    } else if (approved && data.executionError) {
      alert('Aprobat, dar execuția a eșuat: ' + data.executionError);
    }
    loadApprovals();
  }

  async function loadPatches() {
    const container = document.getElementById('patchesGrid');
    if (!container) return;
    container.innerHTML = '<div style="color:var(--text-muted);">Se încarcă...</div>';
    try {
      const list = await rpcCall('patches_list');
      container.innerHTML = '';
      if (!Array.isArray(list) || list.length === 0) {
        container.innerHTML = '<div style="color:var(--text-muted);">Niciun patch propus.</div>';
        return;
      }
      list.slice(0, 20).forEach(function(p) {
        const files = Array.isArray(p.files) ? p.files.map(function(f) { return f.path; }).join(', ') : '';
        const card = document.createElement('div');
        card.className = 'entity-card';
        let actions = '';
        if (p.status === 'proposed') {
          actions = '<button class="card-btn" onclick="patchAction(\\'patch_approve\\', \\'' + p.id + '\\')">Aprobă</button>'
            + '<button class="card-btn" style="color:#f87171; border-color:rgba(248,113,113,0.3);" onclick="patchAction(\\'patch_reject\\', \\'' + p.id + '\\')">Respinge</button>';
        } else if (p.status === 'approved') {
          actions = '<button class="card-btn" onclick="patchAction(\\'patch_publish\\', \\'' + p.id + '\\')">Publică PR</button>';
        }
        card.innerHTML = '<div class="entity-card-header"><span class="entity-card-title">' + escapeHtml(p.title) + '</span><span class="badge blue">' + escapeHtml(p.status) + '</span></div>'
          + '<div class="entity-desc">' + escapeHtml(p.reason || '') + '<br><code>' + escapeHtml(files) + '</code></div>'
          + (actions !== '' ? '<div class="card-action-bar">' + actions + '</div>' : '');
        container.appendChild(card);
      });
    } catch {
      container.innerHTML = '<div style="color:#f87171;">Eroare la încărcarea patchurilor.</div>';
    }
  }

  async function patchAction(method, id) {
    if (!confirm('Confirmi acțiunea ' + method + '?')) return;
    const data = await rpcCall(method, { id: id });
    if (data.error) alert('Eroare: ' + data.error);
    else if (data.prUrl) alert('PR creat: ' + data.prUrl);
    loadPatches();
  }

  async function runEvalsAction() {
    const container = document.getElementById('evalsResult');
    if (!container) return;
    container.innerHTML = '<div style="color:var(--text-muted);">Rulează evaluările...</div>';
    try {
      const report = await rpcCall('evals_run');
      const details = Array.isArray(report.details) ? report.details.map(function(d) {
        return '<div>' + (d.passed ? 'PASS' : 'FAIL') + ' ' + escapeHtml(d.name) + (d.passed ? '' : ' — ' + escapeHtml(d.notes || '')) + '</div>';
      }).join('') : '';
      container.innerHTML = '<div class="entity-card"><div class="entity-card-header"><span class="entity-card-title">Scor ' + report.passedCases + '/' + report.totalCases + '</span></div><div class="entity-desc">' + details + '</div></div>';
    } catch {
      container.innerHTML = '<div style="color:#f87171;">Eroare la rularea evaluărilor.</div>';
    }
  }

  async function loadEvolution() {
    const container = document.getElementById('evolutionInfo');
    if (!container) return;
    try {
      const m = await rpcCall('evolution_metrics');
      container.innerHTML = '<div class="entity-card"><div class="entity-card-header"><span class="entity-card-title">Evoluție</span></div><div class="entity-desc">Euristici: <strong>' + (m.heuristicCount || 0) + '</strong> · Directive: <strong>' + (m.directivesLength || 0) + '</strong> caractere</div></div>';
    } catch {
      container.innerHTML = '';
    }
  }

  async function tuneEvolutionAction() {
    const data = await rpcCall('evolution_tune');
    if (data.error) alert('Eroare: ' + data.error);
    else alert('Tuning complet.');
    loadEvolution();
  }

  async function loadAudit() {
    const container = document.getElementById('auditGrid');
    if (!container) return;
    try {
      const list = await rpcCall('audit_recent', { limit: 20 });
      container.innerHTML = '';
      if (!Array.isArray(list) || list.length === 0) {
        container.innerHTML = '<div style="color:var(--text-muted);">Niciun eveniment încă.</div>';
        return;
      }
      list.forEach(function(e) {
        const card = document.createElement('div');
        card.className = 'entity-card';
        const color = e.status === 'error' ? '#f87171' : e.status === 'blocked' ? '#fbbf24' : '#34d399';
        card.innerHTML = '<div class="entity-card-header"><span class="entity-card-title">' + escapeHtml(e.toolName) + '</span><span class="badge blue" style="color:' + color + ';">' + escapeHtml(e.status) + '</span></div>'
          + '<div class="entity-desc">' + escapeHtml(String(e.resultPreview || '').slice(0, 200)) + '</div>';
        container.appendChild(card);
      });
    } catch {
      container.innerHTML = '<div style="color:#f87171;">Eroare la încărcarea auditului.</div>';
    }
  }

  msgInput.addEventListener('input', function() {
    this.style.height = 'auto';
    this.style.height = (this.scrollHeight) + 'px';
  });

  msgInput.addEventListener('keydown', function(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  });
</script>
</body>
</html>
`;
