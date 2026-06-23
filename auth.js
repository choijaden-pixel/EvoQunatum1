// auth.js
// Handles Login, Admin Dashboard, and Access Code Verification

const ADMIN_SECRET = '1382';
const STORAGE_KEY = 'evo_access_codes';
let activeSessionInterval = null;

// Initialize local storage array if not exists
if (!localStorage.getItem(STORAGE_KEY)) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([]));
}

function getCodes() {
    return JSON.parse(localStorage.getItem(STORAGE_KEY));
}

function saveCodes(codes) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(codes));
}

function generateRandomCode(length = 8) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let code = '';
    for (let i = 0; i < length; i++) {
        code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
}

// Switching Views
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

// Initialize to login view on page load
document.addEventListener('DOMContentLoaded', () => {
    showView('loginView');
});

// Login Logic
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
        showView('adminView');
        return;
    }

    // Check Valid Access Code
    const codes = getCodes();
    const codeObj = codes.find(c => c.code === inputCode);

    if (!codeObj) {
        errorEl.textContent = '존재하지 않는 코드입니다.';
        return;
    }

    const now = new Date().getTime();
    if (now > codeObj.expiresAt) {
        errorEl.textContent = '이용 기간이 만료된 코드입니다.';
        return;
    }

    // Success
    document.getElementById('accessCodeInput').value = '';
    showView('predictorView');
    
    // Start session timer to auto-kick when expired
    if (activeSessionInterval) clearInterval(activeSessionInterval);
    
    const timerEl = document.getElementById('sessionTimer');
    
    activeSessionInterval = setInterval(() => {
        const nowMs = new Date().getTime();
        if (nowMs > codeObj.expiresAt) {
            alert('이용 기간이 만료되었습니다. 메인 화면으로 이동합니다.');
            logout();
            return;
        }

        if (codeObj.durationHours > 10000) {
            timerEl.textContent = "UNLIMITED";
            timerEl.style.color = "#34c759"; // Green
        } else {
            const diffSec = Math.floor((codeObj.expiresAt - nowMs) / 1000);
            const h = Math.floor(diffSec / 3600);
            const m = Math.floor((diffSec % 3600) / 60);
            const s = diffSec % 60;
            timerEl.textContent = `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
            if (h < 1) timerEl.style.color = "#ff3b30"; // Red if < 1 hour
            else timerEl.style.color = "var(--text-primary)";
        }
    }, 1000); // Check every second
}

// Add enter key listener for login
document.getElementById('accessCodeInput').addEventListener('keypress', function (e) {
    if (e.key === 'Enter') {
        attemptLogin();
    }
});

function logout() {
    if (activeSessionInterval) clearInterval(activeSessionInterval);
    showView('loginView');
}

// Admin Logic
function generateCode() {
    let hours = 1;
    const customInput = document.getElementById('customDuration').value;
    
    if (customInput && !isNaN(parseInt(customInput, 10)) && parseInt(customInput, 10) > 0) {
        hours = parseInt(customInput, 10);
    } else {
        hours = parseInt(document.getElementById('codeDuration').value, 10);
    }

    const code = generateRandomCode();
    
    const now = new Date().getTime();
    const expiresAt = now + (hours * 60 * 60 * 1000);

    const codes = getCodes();
    codes.push({
        code: code,
        createdAt: now,
        expiresAt: expiresAt,
        durationHours: hours
    });
    
    saveCodes(codes);
    renderAdminTable();
}

function deleteCode(codeToDelete) {
    if(!confirm(`정말 ${codeToDelete} 코드를 삭제하시겠습니까?`)) return;
    
    let codes = getCodes();
    codes = codes.filter(c => c.code !== codeToDelete);
    saveCodes(codes);
    renderAdminTable();
}

function renderAdminTable() {
    const listEl = document.getElementById('adminCodeList');
    listEl.innerHTML = '';
    
    const codes = getCodes();
    // Sort by newest first
    codes.sort((a, b) => b.createdAt - a.createdAt);

    const now = new Date().getTime();

    if (codes.length === 0) {
        listEl.innerHTML = `<tr><td colspan="4" style="text-align:center; color:gray;">발급된 코드가 없습니다.</td></tr>`;
        return;
    }

    codes.forEach(c => {
        const isExpired = now > c.expiresAt;
        const statusClass = isExpired ? 'status-expired' : 'status-active';
        const statusText = isExpired ? 'EXPIRED' : 'ACTIVE';
        
        let expireString = new Date(c.expiresAt).toLocaleString();
        if (c.durationHours > 10000) expireString = "UNLIMITED";

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong style="font-family: var(--font-heading); color: #0071e3;">${c.code}</strong></td>
            <td>${expireString}</td>
            <td><span class="status-badge ${statusClass}">${statusText}</span></td>
            <td><button class="btn-outline btn-small" style="color:#ff3b30; border-color:rgba(255,59,48,0.3);" onclick="deleteCode('${c.code}')">DELETE</button></td>
        `;
        listEl.appendChild(tr);
    });
}
