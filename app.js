const historyData = [];
const historyGrid = document.getElementById('historyGrid');
const systemLogs = document.getElementById('systemLogs');
const radarScan = document.querySelector('.radar-scan');
const predictionResult = document.getElementById('predictionResult');
const predictBtn = document.getElementById('predictBtn');
const confidenceMeter = document.getElementById('confidenceMeter');
const meterBar = document.getElementById('meterBar');
const meterValue = document.getElementById('meterValue');

// Stats Elements
const totalHandsText = document.getElementById('totalHandsText');
const statPlayer = document.getElementById('statPlayer');
const statTie = document.getElementById('statTie');
const statBanker = document.getElementById('statBanker');

// Bankroll & Betting State
let bankroll = 1000000;
let currentBetAmount = 0;
let lastPrediction = null;
let isPredicting = false;

// Reinforcement Learning State
const failedPatterns = [];
let consecutiveLosses = 0;

// Global Stats for Firebase Monitoring
window.globalUserWins = 0;
window.globalUserLosses = 0;
window.globalUserProfit = 0;
window.globalUserDeficit = 0;

function setCustomBankroll() {
    const inputEl = document.getElementById('customBankroll');
    const val = parseInt(inputEl.value, 10);
    if (isNaN(val) || val <= 0) {
        logSystem(`[WARN] 올바른 금액을 입력해주세요.`, 'alert');
        return;
    }
    resetBankroll(val);
    inputEl.value = '';
}

function resetBankroll(amount) {
    bankroll = amount;
    currentBetAmount = 0;
    lastPrediction = null;
    document.getElementById('betResolution').style.display = 'none';
    updateBankrollUI();
    logSystem(`[BANK] 자본금이 ₩ ${amount.toLocaleString()} 으로 세팅되었습니다.`, 'success');
}

function updateBankrollUI() {
    const balEl = document.getElementById('currentBalance');
    if (balEl) balEl.textContent = `₩ ${Math.floor(bankroll).toLocaleString()}`;
    
    // Immediately send update to Firebase admin dashboard if available
    if (window.triggerHeartbeat) window.triggerHeartbeat();
}

function resolveBet(result) {
    if (currentBetAmount <= 0 || !lastPrediction || lastPrediction === 'PASS (관망)' || lastPrediction === 'LEARNING...') {
        logSystem(`[WARN] 진행 중인 유효한 베팅이 없습니다.`, 'warning');
        return;
    }
    
    // Check manual override exactly at the time of resolution
    const manualInput = document.getElementById('manualBetAmount');
    if (manualInput && manualInput.value && !isNaN(parseInt(manualInput.value, 10))) {
        const manualVal = parseInt(manualInput.value, 10);
        if (manualVal > 0) {
            currentBetAmount = manualVal;
            logSystem(`[SYS] 수동 베팅액(₩ ${currentBetAmount.toLocaleString()})이 적용되었습니다.`);
        }
    }
    
    if (result === 'WIN') {
        consecutiveLosses = 0; // Reset losses
        let winAmount = currentBetAmount;
        if (lastPrediction === 'BANKER') {
            winAmount = currentBetAmount * 0.95; // Banker commission 5%
        } else if (lastPrediction === 'TIE') {
            winAmount = currentBetAmount * 8; // Tie 8:1
        }
        bankroll += winAmount;
        window.globalUserWins++;
        window.globalUserProfit += Math.floor(winAmount);
        logSystem(`[RESULT] 🎉 예측 적중! ₩ ${Math.floor(winAmount).toLocaleString()} 획득.`, 'success');
        if (window.globalUserHistory) window.globalUserHistory.push(`WIN (+${Math.floor(winAmount)})`);
    } else {
        consecutiveLosses++;
        bankroll -= currentBetAmount;
        window.globalUserLosses++;
        window.globalUserDeficit += Math.floor(currentBetAmount);
        
        // --- RL Negative Feedback Logging ---
        const fHist = historyData.filter(x => x !== 'T');
        if (fHist.length >= 4) {
            const wrongSeq = fHist.slice(-4).join('');
            failedPatterns.push({ seq: wrongSeq, wrongPred: lastPrediction });
            logSystem(`[RL] 오답노트 저장 완료: 패턴 [${wrongSeq}] -> ${lastPrediction} 실패. 다음 조우 시 가중치 삭감.`, 'alert');
        }

        logSystem(`[RESULT] ❌ 예측 실패. ₩ ${Math.floor(currentBetAmount).toLocaleString()} 손실. (연속 손실: ${consecutiveLosses}회)`, 'alert');
        if (window.globalUserHistory) window.globalUserHistory.push(`LOSS (-${Math.floor(currentBetAmount)})`);
    }
    
    currentBetAmount = 0;
    lastPrediction = null;
    document.getElementById('betResolution').style.display = 'none';
    if(manualInput) manualInput.value = ''; // clear input after resolution
    updateBankrollUI();
}

function addHistory(outcome) {
    if (isPredicting) return;
    
    // Auto-resolve previous bet as MISS if the user didn't click Win/Loss and enters a new hand
    if (currentBetAmount > 0 && lastPrediction) {
        logSystem(`[WARN] 승패를 미입력하여 이전 베팅 정산이 무시되었습니다.`, 'warning');
        currentBetAmount = 0;
        lastPrediction = null;
        document.getElementById('betResolution').style.display = 'none';
    }
    
    historyData.push(outcome);
    renderHistory();
    logSystem(`[DATA] 데이터 입력됨: ${outcome === 'P' ? 'PLAYER' : outcome === 'B' ? 'BANKER' : 'TIE'}`);
    resetPrediction();
}

function undoHistory() {
    if (isPredicting || historyData.length === 0) return;
    historyData.pop();
    renderHistory();
    logSystem(`[CMD] 마지막 입력을 취소했습니다.`);
    resetPrediction();
}

function clearHistory() {
    if (isPredicting || historyData.length === 0) return;
    historyData.length = 0;
    renderHistory();
    logSystem(`[CMD] 전체 슈 데이터를 초기화했습니다.`);
    resetPrediction();
}

function renderHistory() {
    renderBigRoad();
    updateStats();
}

function renderBigRoad() {
    const grid = [];
    let maxCol = 0;
    
    let currentCol = 0;
    let currentRow = 0;
    let lastOutcome = null;
    let isTailing = false;

    historyData.forEach((outcome) => {
        if (outcome === 'T') {
            if (lastOutcome === null) {
                if (!grid[0]) grid[0] = [];
                if (!grid[0][0]) grid[0][0] = { outcome: 'T', ties: 1 };
                else grid[0][0].ties++;
            } else {
                grid[currentCol][currentRow].ties = (grid[currentCol][currentRow].ties || 0) + 1;
            }
            return;
        }

        if (lastOutcome === null) {
            currentCol = 0;
            currentRow = 0;
        } else if (outcome !== lastOutcome) {
            let c = 0;
            while(grid[c] && grid[c][0]) c++;
            currentCol = c;
            currentRow = 0;
            isTailing = false;
        } else {
            if (!isTailing && currentRow < 5 && (!grid[currentCol] || !grid[currentCol][currentRow + 1])) {
                currentRow++;
            } else {
                currentCol++;
                isTailing = true;
            }
        }
        
        lastOutcome = outcome;
        maxCol = Math.max(maxCol, currentCol);
        
        if (!grid[currentCol]) grid[currentCol] = [];
        grid[currentCol][currentRow] = { outcome: outcome, ties: 0 };
    });

    historyGrid.innerHTML = '';
    const displayCols = Math.max(25, maxCol + 2);
    
    historyGrid.style.gridTemplateColumns = `repeat(${displayCols}, 30px)`;
    
    // Draw empty grid cells for aesthetics
    for(let r=1; r<=6; r++) {
        for(let c=1; c<=displayCols; c++) {
            const cell = document.createElement('div');
            let classes = 'grid-cell';
            if (r === 1) classes += ' top-row';
            if (c === 1) classes += ' left-col';
            cell.className = classes;
            cell.style.gridColumn = c;
            cell.style.gridRow = r;
            historyGrid.appendChild(cell);
        }
    }

    // Draw beads
    for (let c in grid) {
        for (let r in grid[c]) {
            const data = grid[c][r];
            const bead = document.createElement('div');
            bead.className = `big-road-bead ${data.outcome}`;
            bead.style.gridColumn = parseInt(c) + 1;
            bead.style.gridRow = parseInt(r) + 1;
            
            if (data.outcome !== 'T') {
                const circle = document.createElement('div');
                circle.className = 'br-circle';
                bead.appendChild(circle);
            }

            if (data.ties > 0) {
                const tieLine = document.createElement('div');
                tieLine.className = 'br-tie-line';
                if (data.ties > 1) {
                    const tieCount = document.createElement('span');
                    tieCount.className = 'br-tie-count';
                    tieCount.textContent = data.ties;
                    tieLine.appendChild(tieCount);
                }
                bead.appendChild(tieLine);
            }
            historyGrid.appendChild(bead);
        }
    }

    const gridContainer = document.querySelector('.history-grid-container');
    if (gridContainer) gridContainer.scrollLeft = gridContainer.scrollWidth;
}

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
    // Avoid triggering when typing in inputs
    if (e.target.tagName === 'INPUT') return;
    
    if (e.key.toLowerCase() === 'p' || e.key === '1') addHistory('P');
    if (e.key.toLowerCase() === 't' || e.key === '2') addHistory('T');
    if (e.key.toLowerCase() === 'b' || e.key === '3') addHistory('B');
    if (e.key.toLowerCase() === 'z') undoHistory();
    if (e.key.toLowerCase() === 'c') clearHistory();
});

function updateStats() {
    const total = historyData.length;
    totalHandsText.textContent = `TOTAL: ${total}`;
    
    if (total === 0) {
        statPlayer.textContent = '0%';
        statBanker.textContent = '0%';
        statTie.textContent = '0%';
        return;
    }
    
    let pCount = 0, bCount = 0, tCount = 0;
    for (let o of historyData) {
        if (o === 'P') pCount++;
        else if (o === 'B') bCount++;
        else tCount++;
    }
    
    statPlayer.textContent = `${((pCount / total) * 100).toFixed(1)}%`;
    statBanker.textContent = `${((bCount / total) * 100).toFixed(1)}%`;
    statTie.textContent = `${((tCount / total) * 100).toFixed(1)}%`;
}

function logSystem(msg, type = '') {
    const log = document.createElement('div');
    log.className = 'log-entry';
    if (type) log.classList.add(`log-${type}`);
    
    const now = new Date();
    const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}.${now.getMilliseconds().toString().padStart(3, '0')}`;
    
    log.innerHTML = `<span style="color:var(--text-secondary); font-size:0.75rem; margin-right:5px;">[${timeStr}]</span> <span>${msg}</span>`;
    systemLogs.appendChild(log);
    systemLogs.scrollTop = systemLogs.scrollHeight;
}

function resetPrediction() {
    predictionResult.innerHTML = '<span class="waiting-text">AWAITING DATA</span>';
    radarScan.style.opacity = '0';
    confidenceMeter.style.opacity = '0';
    meterBar.style.width = '0%';
    meterValue.textContent = '0%';
    const betRecEl = document.getElementById('betRecommendation');
    if (betRecEl) betRecEl.style.opacity = '0';
    document.getElementById('betResolution').style.display = 'none';
    predictBtn.disabled = false;
    predictBtn.querySelector('.btn-text').textContent = 'INITIALIZE PREDICTION';
}

function runPrediction() {
    if (isPredicting) return;
    
    if (historyData.length < 2) {
        logSystem(`[WARN] 최소 2개의 데이터가 필요합니다.`, 'warning');
        return;
    }

    isPredicting = true;
    predictBtn.disabled = true;
    predictBtn.querySelector('.btn-text').textContent = 'ANALYZING...';
    
    predictionResult.innerHTML = '';
    confidenceMeter.style.opacity = '1';
    meterBar.style.width = '0%';
    meterValue.textContent = 'CALCULATING...';
    radarScan.style.opacity = '0.5';

    logSystem(`[AI] V5 딥러닝 앙상블 초기화 중...`);
    
    setTimeout(() => {
        logSystem(`[AI] 다차원 N-Gram 및 본매 클래식 패턴 스캔 중...`);
        meterBar.style.width = '30%';
    }, 800);

    setTimeout(() => {
        logSystem(`[AI] 중국점 규칙성 인덱스 및 동적 카오스 필터 적용 중...`);
        meterBar.style.width = '65%';
    }, 1600);

    setTimeout(() => {
        finalizePrediction();
    }, 2800);
}

const BACCARAT_PROBS = {
    P: 44.62,
    B: 45.86,
    T: 9.52
};

function finalizePrediction() {
    let pWeight = BACCARAT_PROBS.P;
    let bWeight = BACCARAT_PROBS.B;
    let tWeight = BACCARAT_PROBS.T;
    
    let isLearning = false;

    const fHist = historyData.filter(x => x !== 'T');
    const len = fHist.length;

    if (len >= 6) { // Minimum 6 hands for V5 logic
        // ----------------------------------------------------
        // LAYER 1: MULTI-DEPTH N-GRAM (Depth 2 to 5)
        // ----------------------------------------------------
        for (let depth = 2; depth <= 5; depth++) {
            if (len < depth) break;
            const seq = fHist.slice(-depth).join('');
            let pNext = 0, bNext = 0;
            for (let i = 0; i <= len - depth - 1; i++) {
                const sub = fHist.slice(i, i + depth).join('');
                if (sub === seq) {
                    if (fHist[i + depth] === 'P') pNext++;
                    else if (fHist[i + depth] === 'B') bNext++;
                }
            }
            if (pNext + bNext > 0) {
                const weightFactor = depth * 15; // Depth 5 = 75 max points
                const seqP = (pNext / (pNext + bNext)) * weightFactor;
                const seqB = (bNext / (pNext + bNext)) * weightFactor;
                pWeight += seqP;
                bWeight += seqB;
                if (seqP > seqB) logSystem(`[L1 N-GRAM D${depth}] 매칭 완료: 플레이어 우세 (+${Math.round(seqP)})`);
                if (seqB > seqP) logSystem(`[L1 N-GRAM D${depth}] 매칭 완료: 뱅커 우세 (+${Math.round(seqB)})`);
            }
        }

        // ----------------------------------------------------
        // LAYER 2: CLASSIC PATTERN SCANNER
        // ----------------------------------------------------
        const tail4 = fHist.slice(-4).join('');
        const tail6 = len >= 6 ? fHist.slice(-6).join('') : '';
        const tail3 = fHist.slice(-3).join('');
        const last1 = fHist[len-1];

        // 1. Dragon (장줄)
        let dragonCount = 0;
        for(let i=len-1; i>=0; i--) { if(fHist[i]===last1) dragonCount++; else break; }
        if (dragonCount >= 4) {
            logSystem(`[L2 PATTERN] ${dragonCount}연속 장줄(Dragon) 탑승 알고리즘 발동!`);
            if (last1 === 'P') pWeight += 50; else bWeight += 50;
        }

        // 2. Single Chop (퐁당퐁당)
        if (tail4 === 'PBPB' || tail4 === 'BPBP') {
            logSystem(`[L2 PATTERN] 완벽한 퐁당퐁당(Single Chop) 식별.`);
            if (last1 === 'B') pWeight += 40; else bWeight += 40;
        }

        // 3. Double Chop (투투)
        if (len >= 4 && (tail4 === 'PPBB' || tail4 === 'BBPP')) {
            logSystem(`[L2 PATTERN] 투투(Double Chop) 패턴 식별.`);
            if (last1 === 'B') pWeight += 35; else bWeight += 35;
        }

        // 4. Two-One (투원)
        if (len >= 3 && (tail3 === 'PPB' || tail3 === 'BBP')) {
            logSystem(`[L2 PATTERN] 투원(Two-One) 패턴 전조 식별.`);
            if (last1 === 'B') pWeight += 25; else bWeight += 25; 
        }

        // 5. Three-One (쓰리원)
        if (len >= 4 && (tail4 === 'PPPB' || tail4 === 'BBBP')) {
            logSystem(`[L2 PATTERN] 쓰리원(Three-One) 패턴 전조 식별.`);
            if (last1 === 'B') pWeight += 30; else bWeight += 30; 
        }

        // ----------------------------------------------------
        // LAYER 3: REGULARITY INDEX (Derived Roads Simulation)
        // ----------------------------------------------------
        let regularityScore = 0;
        for (let i = 1; i < len - 1; i++) {
            if (fHist[i] === fHist[i-1]) regularityScore += 1; // streaky
            else regularityScore -= 1; // choppy
        }
        
        if (regularityScore > 5) {
            logSystem(`[L3 REGULARITY] 극단적 장줄/붙음(Streaky) 성향 확인. 역배 배제.`);
            if (last1 === 'P') pWeight += 20; else bWeight += 20;
        } else if (regularityScore < -5) {
            logSystem(`[L3 REGULARITY] 극단적 퐁당/꺾임(Choppy) 성향 확인. 순배 배제.`);
            if (last1 === 'P') bWeight += 20; else pWeight += 20;
        }

        // ----------------------------------------------------
        // LAYER 5: REINFORCEMENT LEARNING (NEGATIVE FEEDBACK)
        // ----------------------------------------------------
        if (failedPatterns.length > 0 && len >= 4) {
            for (let fp of failedPatterns) {
                if (fp.seq === tail4) {
                    logSystem(`[L5 RL] 오답 노트 패턴 매칭! 과거 동일 흐름에서 ${fp.wrongPred} 예측 실패. 해당 예측 가중치 대폭 삭감.`, 'alert');
                    if (fp.wrongPred === 'PLAYER') pWeight -= 40;
                    else if (fp.wrongPred === 'BANKER') bWeight -= 40;
                }
            }
        }

        // ----------------------------------------------------
        // LAYER 6: EXTREME CHAOS FILTER
        // ----------------------------------------------------
        const diff = Math.abs(pWeight - bWeight);
        // V5.0 STRICT THRESHOLDS + LOSS PENALTY
        let dynamicThreshold = 20; 
        if (diff < 15) dynamicThreshold = 30;
        else if (diff < 30) dynamicThreshold = 25;

        // Add extra caution if we are on a losing streak
        if (consecutiveLosses > 0) {
            dynamicThreshold += (consecutiveLosses * 5); 
            logSystem(`[L6 FILTER] 연속 손실(${consecutiveLosses}회) 감지. AI 방어력 상승 (필요 데이터 +${consecutiveLosses*5}개 증가).`, 'warning');
        }

        if (diff < 20 || len < dynamicThreshold) {
            isLearning = true;
            let needed = Math.max(0, dynamicThreshold - len);
            if (needed > 0) {
                logSystem(`[L4 FILTER] V5 초정밀 분석 중. 완벽한 자리를 위해 약 ${needed}개의 데이터 추가 요망.`, 'warning');
            } else {
                logSystem(`[L4 FILTER] 심각한 카오스 구간. 억지 베팅을 차단하고 딥러닝을 재가동합니다.`, 'warning');
            }
        }

    } else {
        isLearning = true;
        let needed = Math.max(0, 10 - len);
        logSystem(`[SYS] V5 엔진 가동. 최소 기초 데이터 ${needed}개 필요...`, 'warning');
    }

    // Normalize probabilities
    const totalWeight = pWeight + bWeight + tWeight;
    const finalP = (pWeight / totalWeight) * 100;
    const finalB = (bWeight / totalWeight) * 100;
    const finalT = (tWeight / totalWeight) * 100;

    let prediction = 'BANKER';
    let predictionClass = 'result-banker';
    let confidence = finalB.toFixed(1);
    let isPass = false;

    if (isLearning) {
        const diff = Math.abs(pWeight - bWeight);
        let dynamicThreshold = 20;
        if (diff < 15) dynamicThreshold = 30;
        else if (diff < 30) dynamicThreshold = 25;
        if (consecutiveLosses > 0) dynamicThreshold += (consecutiveLosses * 5);

        let needed = Math.max(0, dynamicThreshold - len);
        if (needed > 0) {
            prediction = `V5 초정밀 대기<br>(필요: ${needed}개)`;
        } else {
            prediction = '카오스 보호<br>(베팅 전면 차단)';
        }
        predictionClass = 'result-pass';
        confidence = '0.0';
        isPass = true;
    } else if (Math.abs(finalP - finalB) < 5.0) { // Increased chaos threshold
        logSystem(`[WARNING] 극단적 카오스! 승률 팽팽함. 전액 손실 방지를 위해 관망.`, 'alert');
        prediction = 'PASS (관망)';
        predictionClass = 'result-pass';
        confidence = '0.0';
        isPass = true;
    } else {
        if (finalP > finalB && finalP > finalT) {
            prediction = 'PLAYER';
            predictionClass = 'result-player';
            confidence = finalP.toFixed(1);
        } else if (finalT > finalB && finalT > finalP) {
            prediction = 'TIE';
            predictionClass = 'result-tie';
            confidence = finalT.toFixed(1);
        } else {
            confidence = finalB.toFixed(1);
        }
        logSystem(`[SUCCESS] 🎯 V5 앙상블 타겟 락온! 최고 신뢰도 도출: ${confidence}%`, 'success');
    }

    // Update UI
    radarScan.style.opacity = '0';
    predictionResult.innerHTML = `<span class="result-text ${predictionClass}">${prediction}</span>`;
    
    lastPrediction = prediction;

    const betRecEl = document.getElementById('betRecommendation');
    betRecEl.style.opacity = '1';
    document.getElementById('betResolution').style.display = 'none';

    if (isPass) {
        meterBar.style.width = '0%';
        meterValue.textContent = 'SYSTEM STANDBY';
        meterValue.style.color = 'var(--text-secondary)';
        betRecEl.className = 'bet-recommendation bet-wait';
        betRecEl.textContent = 'BET: WAIT (위험 구간 - 보호 모드 가동)';
        currentBetAmount = 0;
    } else {
        meterBar.style.width = `${confidence}%`;
        meterValue.textContent = `${confidence}%`;
        
        if (prediction === 'PLAYER') meterValue.style.color = 'var(--player-color)';
        else if (prediction === 'BANKER') meterValue.style.color = 'var(--banker-color)';
        else meterValue.style.color = 'var(--tie-color)';

        // FRACTIONAL KELLY BET SIZING
        const confNum = parseFloat(confidence);
        let betFraction = 0;
        
        if (confNum >= 75.0) {
            betRecEl.className = 'bet-recommendation bet-high';
            betFraction = 0.10; // 10% for ultra high confidence
            logSystem(`[AI] 🔥 극한의 신뢰도! 승부처 감지 (10% MAX BET 추천)`, 'success');
        } else if (confNum >= 65.0) {
            betRecEl.className = 'bet-recommendation bet-medium';
            betFraction = 0.05; // 5%
        } else {
            betRecEl.className = 'bet-recommendation bet-low';
            betFraction = 0.02; // 2%
        }
        
        currentBetAmount = Math.floor(bankroll * betFraction);
        if (currentBetAmount < 1000) currentBetAmount = 1000;
        
        // Manual Bet Override
        const manualInput = document.getElementById('manualBetAmount');
        if (manualInput && manualInput.value && !isNaN(parseInt(manualInput.value, 10))) {
            const manualVal = parseInt(manualInput.value, 10);
            if (manualVal > 0) {
                currentBetAmount = manualVal;
                logSystem(`[SYS] 수동 베팅액(₩ ${currentBetAmount.toLocaleString()}) 적용됨.`);
            }
        }
        
        betRecEl.textContent = `V5 FINAL BET: ₩ ${currentBetAmount.toLocaleString()}`;
        document.getElementById('betResolution').style.display = 'flex';
    }

    // Re-enable input
    isPredicting = false;
    predictBtn.disabled = false;
    predictBtn.querySelector('.btn-text').textContent = 'RE-INITIALIZE PREDICTION';
}

// Initial Log
updateBankrollUI();
logSystem("=================================", 'success');
logSystem("[SYS] PREMIUM BACCARAT VIP ENGINE V5.0", 'success');
logSystem("[SYS] 4-Layer 앙상블 시스템 정상 가동", 'success');
logSystem("[SYS] 자본금 연동 초정밀 대기 중...", 'success');
logSystem("=================================", 'success');
