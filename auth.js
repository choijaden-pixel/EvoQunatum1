// auth.js
// Handles Login, Admin Dashboard, and Access Code Verification using Stateless Cryptographic Tokens

const ADMIN_SECRET = '1382';
const APP_SECRET_KEY = 'QUANTUM_EVO_V6_SUPER_SECRET'; // Used for hashing
const STORAGE_KEY = 'evo_admin_history'; // Only used for Admin UI History, not for validation
const FIREBASE_DB_URL = 'https://evoquantum-default-rtdb.firebaseio.com';

let activeSessionInterval = null;
let heartbeatInterval = null;
let adminMonitorInterval = null;

let currentUserCode = null;
let currentUserIP = 'Unknown IP';
let loginTimestamp = null;

// Expose globally for app.js to push win/loss history
window.globalUserHistory = [];
window.triggerHeartbeat = null; // Will point to the PUT function

// Simple fast hash function to create a 4-char signature
function simpleHash(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        hash = ((hash << 5) - hash) + str.charCodeAt(i);
        hash |= 0; 
    }
    return Math.abs(hash).toString(36).substring(0, 4).toUpperCase().padStart(4, '0');
}

// History DB for Admin view only
if (!localStorage.getItem(STORAGE_KEY)) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([]));
}
function getAdminHistory() { return JSON.parse(localStorage.getItem(STORAGE_KEY)); }
function saveAdminHistory(history) { localStorage.setItem(STORAGE_KEY, JSON.stringify(history)); }

// View Management
function showView(viewId) {
    document.getElementById('loginView').classList.remove('active');
    document.getElementById('loginView').style.display = 'none';
    document.getElementById('adminView').classList.remove('active');
    document.getElementById('adminView').style.display = 'none';
    document.getElementById('predictorView').classList.remove('active');
    document.getElementById('predictorView').style.display = 'none';

    const target = document.getElementById(viewId);
    target.style.display = 'flex';
    target.classList.add('active');
}

document.addEventListener('DOMContentLoaded', () => { showView('loginView'); });

// --- AUTHENTICATION (STATELESS VERIFICATION) ---
function attemptLogin() {
    const inputCode = document.getElementById('accessCodeInput').value.trim().toUpperCase();
    const errorEl = document.getElementById('loginError');
    errorEl.textContent = '';

    if (!inputCode) {
        errorEl.textContent = '코드를 입력해주세요.';
        return;
    }

    // Check Admin
    if (inputCode === ADMIN_SECRET) {
        document.getElementById('accessCodeInput').value = '';
        renderAdminTable();
        startAdminMonitor(); // Start live tracking
        showView('adminView');
        return;
    }

    // STATELESS TOKEN VERIFICATION
    // Format: EVO-PAYLOAD-SALT-SIGNATURE
    const parts = inputCode.split('-');
    if (parts.length !== 4 || parts[0] !== 'EVO') {
        errorEl.textContent = '유효하지 않은 코드 형식입니다.';
        return;
    }

    const payload = parts[1];
    const salt = parts[2];
    const signature = parts[3];

    // Verify cryptographic signature
    const expectedSignature = simpleHash(payload + salt + APP_SECRET_KEY);
    if (signature !== expectedSignature) {
        errorEl.textContent = '위조되거나 변조된 코드입니다.';
        return;
    }

    // Parse Expiration
    const expiresAt = parseInt(payload, 36);
    const nowMs = new Date().getTime();

    if (nowMs > expiresAt) {
        errorEl.textContent = '이용 기간이 만료된 코드입니다.';
        return;
    }

    // Success!
    document.getElementById('accessCodeInput').value = '';
    
    // Setup User Session State
    currentUserCode = inputCode;
    window.globalUserHistory = []; // Reset local activity history

    // Fetch permanent history from DB to restore stats
    fetch(`${FIREBASE_DB_URL}/code_history/${currentUserCode}.json`)
        .then(r => r.json())
        .then(data => {
            if (data) {
                window.globalUserWins = data.wins || 0;
                window.globalUserLosses = data.losses || 0;
                window.globalUserProfit = data.profit || 0;
                window.globalUserDeficit = data.deficit || 0;
                loginTimestamp = data.firstLogin || nowMs;
            } else {
                window.globalUserWins = 0;
                window.globalUserLosses = 0;
                window.globalUserProfit = 0;
                window.globalUserDeficit = 0;
                loginTimestamp = nowMs;
            }
        })
        .catch(e => {
            window.globalUserWins = 0;
            window.globalUserLosses = 0;
            window.globalUserProfit = 0;
            window.globalUserDeficit = 0;
            loginTimestamp = nowMs;
        });
    
    // Fetch IP and start heartbeat
    fetch('https://api.ipify.org?format=json')
        .then(r => r.json())
        .then(data => { currentUserIP = data.ip; startHeartbeat(); })
        .catch(e => { currentUserIP = 'IP_HIDDEN'; startHeartbeat(); });

    showView('predictorView');
    
    // Start session timer to auto-kick and update UI
    if (activeSessionInterval) clearInterval(activeSessionInterval);
    const timerEl = document.getElementById('sessionTimer');
    
    activeSessionInterval = setInterval(() => {
        const currentMs = new Date().getTime();
        if (currentMs > expiresAt) {
            alert('이용 기간이 만료되었습니다. 메인 화면으로 이동합니다.');
            logout();
            return;
        }

        // Unlimited check (e.g. expires in year 2100+)
        if (expiresAt > currentMs + (3650 * 24 * 60 * 60 * 1000)) { 
            timerEl.textContent = "UNLIMITED";
            timerEl.style.color = "#34c759"; // Green
        } else {
            const diffSec = Math.floor((expiresAt - currentMs) / 1000);
            const h = Math.floor(diffSec / 3600);
            const m = Math.floor((diffSec % 3600) / 60);
            const s = diffSec % 60;
            timerEl.textContent = `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
            if (h < 1) timerEl.style.color = "#ff3b30"; // Red
            else timerEl.style.color = "var(--text-primary)";
        }
    }, 1000);
}

// --- FIREBASE REST HEARTBEAT ---
function startHeartbeat() {
    if (heartbeatInterval) clearInterval(heartbeatInterval);
    sendHeartbeat(); // initial send
    heartbeatInterval = setInterval(sendHeartbeat, 5000); // Every 5 seconds
}

function sendHeartbeat() {
    if (!currentUserCode) return;
    
    // Fallback to get bankroll from DOM if app.js is not perfectly hooked yet
    const brEl = document.getElementById('currentBalance');
    let bankrollStr = brEl ? brEl.textContent : '₩ 0';
    
    const payload = {
        ip: currentUserIP,
        loginTime: loginTimestamp,
        lastActive: new Date().getTime(),
        bankroll: bankrollStr,
        history: window.globalUserHistory.slice(-5), // Send only last 5 activities
        wins: window.globalUserWins || 0,
        losses: window.globalUserLosses || 0,
        profit: window.globalUserProfit || 0,
        deficit: window.globalUserDeficit || 0
    };

    fetch(`${FIREBASE_DB_URL}/sessions/${currentUserCode}.json`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    }).catch(e => console.log('Heartbeat failed'));
    
    // Update Permanent History DB
    const permPayload = {
        firstLogin: loginTimestamp,
        lastActive: new Date().getTime(),
        wins: window.globalUserWins || 0,
        losses: window.globalUserLosses || 0,
        profit: window.globalUserProfit || 0,
        deficit: window.globalUserDeficit || 0
    };
    fetch(`${FIREBASE_DB_URL}/code_history/${currentUserCode}.json`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(permPayload)
    }).catch(e => console.log('Perm Log failed'));

    // Check if kicked by Admin
    fetch(`${FIREBASE_DB_URL}/kicks/${currentUserCode}.json`)
        .then(r => r.json())
        .then(data => {
            if (data && data.kicked) {
                alert("🚨 관리자에 의해 강제 로그아웃 되었습니다.");
                fetch(`${FIREBASE_DB_URL}/kicks/${currentUserCode}.json`, { method: 'DELETE' }); // Clear kick flag
                logout();
            }
        }).catch(e => console.log('Kick check failed'));
}

window.triggerHeartbeat = sendHeartbeat; // Allow app.js to force an update on click

document.getElementById('accessCodeInput').addEventListener('keypress', function (e) {
    if (e.key === 'Enter') attemptLogin();
});

function logout() {
    if (activeSessionInterval) clearInterval(activeSessionInterval);
    if (heartbeatInterval) clearInterval(heartbeatInterval);
    if (adminMonitorInterval) clearInterval(adminMonitorInterval);
    currentUserCode = null;
    showView('loginView');
}

// --- ADMIN LOGIC (STATELESS GENERATOR) ---
function generateCode() {
    let hours = 1;
    const customInput = document.getElementById('customDuration').value;
    
    if (customInput && !isNaN(parseInt(customInput, 10)) && parseInt(customInput, 10) > 0) {
        hours = parseInt(customInput, 10);
    } else {
        hours = parseInt(document.getElementById('codeDuration').value, 10);
    }

    const nowMs = new Date().getTime();
    let expiresAt = nowMs + (hours * 60 * 60 * 1000);
    
    // If unlimited (> 8000 hours), set to year 2099
    if (hours > 8000) expiresAt = new Date('2099-12-31').getTime();

    // Create Stateless Cryptographic Code
    const payload = expiresAt.toString(36).toUpperCase(); // Encode timestamp
    const salt = Math.random().toString(36).substring(2, 6).toUpperCase(); // Random 4-char salt
    const signature = simpleHash(payload + salt + APP_SECRET_KEY); // Generate signature
    
    const finalCode = `EVO-${payload}-${salt}-${signature}`;

    // Save to Admin Local History just for display
    const history = getAdminHistory();
    history.push({
        code: finalCode,
        createdAt: nowMs,
        expiresAt: expiresAt,
        durationHours: hours
    });
    saveAdminHistory(history);
    renderAdminTable();
}

function deleteHistory(codeToDelete) {
    if(!confirm(`[주의] 코드를 기록에서만 지우며, 발급된 코드 자체의 효력은 파기되지 않습니다.\n정말 삭제하시겠습니까?`)) return;
    let history = getAdminHistory();
    history = history.filter(c => c.code !== codeToDelete);
    saveAdminHistory(history);
    renderAdminTable();
}

function renderAdminTable() {
    const listEl = document.getElementById('adminCodeList');
    listEl.innerHTML = '';
    
    const history = getAdminHistory();
    history.sort((a, b) => b.createdAt - a.createdAt);

    const now = new Date().getTime();

    if (history.length === 0) {
        listEl.innerHTML = `<tr><td colspan="4" style="text-align:center; color:gray;">발급 내역이 없습니다.</td></tr>`;
        return;
    }

    history.forEach(c => {
        const isExpired = now > c.expiresAt;
        const statusClass = isExpired ? 'status-expired' : 'status-active';
        const statusText = isExpired ? 'EXPIRED' : 'ACTIVE';
        
        let expireString = new Date(c.expiresAt).toLocaleString();
        if (c.durationHours > 8000) expireString = "UNLIMITED";

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong style="font-family: var(--font-heading); color: #0071e3;">${c.code}</strong></td>
            <td>${expireString}</td>
            <td><span class="status-badge ${statusClass}">${statusText}</span></td>
            <td><button class="btn-outline btn-small" style="color:#ff3b30; border-color:rgba(255,59,48,0.3);" onclick="deleteHistory('${c.code}')">DEL HIST</button></td>
        `;
        listEl.appendChild(tr);
    });
}

// --- ADMIN LIVE MONITORING ---
function startAdminMonitor() {
    if (adminMonitorInterval) clearInterval(adminMonitorInterval);
    fetchLiveUsers(); // initial
    fetchPermanentHistory(); // initial perm history fetch
    adminMonitorInterval = setInterval(fetchLiveUsers, 2000); // Poll live users every 2s
}

function fetchLiveUsers() {
    fetch(`${FIREBASE_DB_URL}/sessions.json`)
        .then(r => r.json())
        .then(data => {
            renderLiveUsers(data);
        })
        .catch(e => console.log('Live monitor fetch failed'));
}

function renderLiveUsers(sessionsData) {
    const listEl = document.getElementById('liveUserList');
    listEl.innerHTML = '';
    
    if (!sessionsData) {
        listEl.innerHTML = `<tr><td colspan="9" style="text-align:center; color:gray;">접속 중인 유저가 없습니다.</td></tr>`;
        return;
    }

    const now = new Date().getTime();
    let count = 0;

    for (let code in sessionsData) {
        const session = sessionsData[code];
        
        // If last active was more than 30 seconds ago, consider them offline/dead session
        const inactiveTimeMs = now - session.lastActive;
        if (inactiveTimeMs > 30000) continue; 
        
        count++;

        let timeStr = new Date(session.loginTime).toLocaleTimeString();
        let activeStr = Math.floor(inactiveTimeMs / 1000) + '초 전';
        if (inactiveTimeMs < 3000) activeStr = '<span style="color:#34c759; font-weight:bold;">LIVE</span>';

        // Render stats
        const wins = session.wins || 0;
        const losses = session.losses || 0;
        const profit = session.profit || 0;
        const deficit = session.deficit || 0;

        // Render history tags
        let historyHtml = '';
        if (session.history && Array.isArray(session.history)) {
            session.history.forEach(h => {
                if (h.includes('WIN')) {
                    historyHtml += `<span style="background:rgba(52,199,89,0.1); color:#34c759; padding:2px 6px; border-radius:4px; font-size:0.75rem; margin-right:4px; display:inline-block; margin-bottom:2px;">${h}</span>`;
                } else if (h.includes('LOSS')) {
                    historyHtml += `<span style="background:rgba(255,59,48,0.1); color:#ff3b30; padding:2px 6px; border-radius:4px; font-size:0.75rem; margin-right:4px; display:inline-block; margin-bottom:2px;">${h}</span>`;
                } else {
                    historyHtml += `<span style="background:rgba(0,0,0,0.05); padding:2px 6px; border-radius:4px; font-size:0.75rem; margin-right:4px; display:inline-block; margin-bottom:2px;">${h}</span>`;
                }
            });
        }

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong>${code}</strong></td>
            <td><code style="background:#f5f5f7; padding:2px 6px; border-radius:4px;">${session.ip}</code></td>
            <td>${timeStr}</td>
            <td>${activeStr}</td>
            <td style="font-weight:bold;">${session.bankroll}</td>
            <td><span style="color:#34c759;">${wins}승</span> / <span style="color:#ff3b30;">${losses}패</span></td>
            <td>
                <div style="color:#34c759; font-size:0.85rem;">+₩ ${profit.toLocaleString()}</div>
                <div style="color:#ff3b30; font-size:0.85rem;">-₩ ${deficit.toLocaleString()}</div>
            </td>
            <td style="max-width: 250px;">${historyHtml}</td>
            <td><button class="btn btn-small" style="background:#ff3b30; color:#fff;" onclick="kickUser('${code}')">KICK</button></td>
        `;
        listEl.appendChild(tr);
    }

    if (count === 0) {
        listEl.innerHTML = `<tr><td colspan="9" style="text-align:center; color:gray;">접속 중인 유저가 없습니다.</td></tr>`;
    }
}

function kickUser(code) {
    if(!confirm(`[경고] 접속 중인 유저(${code})의 화면을 강제 종료하고 쫓아내시겠습니까?`)) return;
    
    fetch(`${FIREBASE_DB_URL}/kicks/${code}.json`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kicked: true, timestamp: new Date().getTime() })
    }).then(() => {
        alert("강제 추방 명령이 서버로 전송되었습니다. (약 5초 내 유저 로그아웃 처리됨)");
    }).catch(e => alert("명령 전송 실패"));
}

// --- ADMIN PERMANENT HISTORY ---
function fetchPermanentHistory() {
    fetch(`${FIREBASE_DB_URL}/code_history.json`)
        .then(r => r.json())
        .then(data => {
            renderPermanentHistory(data);
        })
        .catch(e => console.log('Perm history fetch failed'));
}

function renderPermanentHistory(historyData) {
    const listEl = document.getElementById('permanentUserList');
    listEl.innerHTML = '';
    
    if (!historyData) {
        listEl.innerHTML = `<tr><td colspan="6" style="text-align:center; color:gray;">영구 보존된 내역이 없습니다.</td></tr>`;
        return;
    }

    const now = new Date().getTime();
    let count = 0;

    // Convert to array and sort by last active descending
    const arr = [];
    for (let code in historyData) {
        arr.push({ code: code, ...historyData[code] });
    }
    arr.sort((a, b) => b.lastActive - a.lastActive);

    arr.forEach(session => {
        count++;

        let firstLoginStr = session.firstLogin ? new Date(session.firstLogin).toLocaleString() : 'N/A';
        let lastActiveStr = session.lastActive ? new Date(session.lastActive).toLocaleString() : 'N/A';

        // Render stats
        const wins = session.wins || 0;
        const losses = session.losses || 0;
        const profit = session.profit || 0;
        const deficit = session.deficit || 0;

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong style="color:var(--accent-blue);">${session.code}</strong></td>
            <td style="font-size:0.85rem;">${firstLoginStr}</td>
            <td style="font-size:0.85rem;">${lastActiveStr}</td>
            <td><span style="color:#34c759; font-weight:bold;">${wins}승</span> / <span style="color:#ff3b30; font-weight:bold;">${losses}패</span></td>
            <td>
                <div style="color:#34c759; font-weight:bold;">+₩ ${profit.toLocaleString()}</div>
                <div style="color:#ff3b30; font-weight:bold;">-₩ ${deficit.toLocaleString()}</div>
            </td>
            <td><button class="btn-outline btn-small" style="color:#ff3b30; border-color:rgba(255,59,48,0.3);" onclick="deletePermanentHistory('${session.code}')">내역 삭제</button></td>
        `;
        listEl.appendChild(tr);
    });

    if (count === 0) {
        listEl.innerHTML = `<tr><td colspan="6" style="text-align:center; color:gray;">영구 보존된 내역이 없습니다.</td></tr>`;
    }
}

function deletePermanentHistory(code) {
    if(!confirm(`[초토화 경고] 해당 코드(${code})의 영구 보존 내역을 DB에서 완전히 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.`)) return;
    
    fetch(`${FIREBASE_DB_URL}/code_history/${code}.json`, {
        method: 'DELETE'
    }).then(() => {
        alert("내역이 영구 삭제되었습니다.");
        fetchPermanentHistory();
    }).catch(e => alert("삭제 실패"));
}
