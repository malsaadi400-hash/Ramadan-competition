import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
import { getAuth, signInAnonymously, onAuthStateChanged, signInWithCustomToken } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';
import { getFirestore, doc, setDoc, getDoc } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js';

let currentGrade = 5;
let gradesData = {}; 
let timerInterval;
let interactionTimeout;
let timeLeft;
let user = null;
let db = null;
let auth = null;
const appId = typeof __app_id !== 'undefined' ? __app_id : 'ramadan-quiz-cobihi-2024';

const gradeNames = {5: "الخامس", 6: "السادس", 7: "السابع", 8: "الثامن", 9: "التاسع", 10: "العاشر"};
const gradeIcons = {5: "🎒", 6: "📚", 7: "🖋️", 8: "🧪", 9: "📐", 10: "🎓"};
const categories = ["القرآن الكريم وتجويده", "السنة النبوية", "العقيدة", "الفقه", "السيرة", "القيم والأخلاق"];
let currentAdminCategory = 0;

function ensureCategoryCounts(config) {
    if (!config) return [20, 20, 20, 20, 20, 20];
    if (Array.isArray(config.catCounts) && config.catCounts.length === categories.length) {
        config.catCounts = config.catCounts.map(v => {
            const num = parseInt(v, 10);
            return Number.isNaN(num) ? 20 : Math.min(20, Math.max(1, num));
        });
        return config.catCounts;
    }
    const total = Math.max(1, parseInt(config.totalQuestions || 60, 10));
    const base = Math.floor(total / categories.length);
    const rem = total % categories.length;
    config.catCounts = categories.map((_, idx) => Math.min(20, Math.max(1, base + (idx < rem ? 1 : 0))));
    return config.catCounts;
}

function syncTotalQuestionsFromCategories(config) {
    const counts = ensureCategoryCounts(config);
    config.totalQuestions = counts.reduce((sum, n) => sum + n, 0);
}

function normalizeLoadedData() {
    for (let g = 5; g <= 10; g++) {
        if (!gradesData[g] || !gradesData[g].config) continue;
        syncTotalQuestionsFromCategories(gradesData[g].config);
    }
}

function playSound(type) {
    const context = new (window.AudioContext || window.webkitAudioContext)();
    const now = context.currentTime;
    if (type === 'correct') {
        const numClaps = 30; 
        for(let j=0; j<numClaps; j++) {
            const clapTime = now + (j * 0.08) + (Math.random() * 0.05);
            const bufferSize = context.sampleRate * 0.2;
            const buffer = context.createBuffer(1, bufferSize, context.sampleRate);
            const data = buffer.getChannelData(0);
            for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
            const noise = context.createBufferSource(); noise.buffer = buffer;
            const filter = context.createBiquadFilter(); filter.type = 'bandpass'; filter.frequency.value = 1100 + (Math.random() * 400);
            const gain = context.createGain(); gain.gain.setValueAtTime(0, clapTime); gain.gain.linearRampToValueAtTime(0.8, clapTime + 0.01); gain.gain.exponentialRampToValueAtTime(0.01, clapTime + 0.18);
            noise.connect(filter); filter.connect(gain); gain.connect(context.destination); noise.start(clapTime);
        }
        [523.25, 659.25, 783.99, 1046.50].forEach((f, i) => {
            const osc = context.createOscillator(); const g = context.createGain(); osc.type = 'sine'; osc.frequency.setValueAtTime(f, now);
            g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(0.4, now + 0.2); g.gain.exponentialRampToValueAtTime(0.001, now + 2.0);
            osc.connect(g); g.connect(context.destination); osc.start(now); osc.stop(now + 2.0);
        });
    } else if (type === 'wrong') {
        const osc = context.createOscillator(); const g = context.createGain(); const osc2 = context.createOscillator();
        osc.type = 'triangle'; osc.frequency.setValueAtTime(220, now); osc.frequency.exponentialRampToValueAtTime(80, now + 1.2);
        osc2.type = 'sine'; osc2.frequency.setValueAtTime(215, now); osc2.frequency.exponentialRampToValueAtTime(75, now + 1.2);
        g.gain.setValueAtTime(0.4, now); g.gain.exponentialRampToValueAtTime(0.001, now + 1.5);
        osc.connect(g); osc2.connect(g); g.connect(context.destination);
        osc.start(now); osc2.start(now); osc.stop(now + 1.5); osc2.stop(now + 1.5);
    }
}

async function initializeFirebase() {
    try {
        const firebaseConfig = JSON.parse(__firebase_config);
        const app = initializeApp(firebaseConfig);
        auth = getAuth(app);
        db = getFirestore(app);
        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) { await signInWithCustomToken(auth, __initial_auth_token); } 
        else { await signInAnonymously(auth); }
        onAuthStateChanged(auth, async (au) => {
            if (au) {
                user = au; await loadData();
                document.getElementById('loading-overlay').style.opacity = '0';
                setTimeout(() => document.getElementById('loading-overlay').style.display = 'none', 500);
            }
        });
    } catch (err) {
        loadLocalData();
        refreshView();
        renderGradeTabs();
        document.getElementById('loading-overlay').style.display = 'none';
    }
    populateDropdowns();
}

function populateDropdowns() {
    const totalSel = document.getElementById('admin-total-questions');
    const limitSel = document.getElementById('admin-q-limit');
    const catQSel = document.getElementById('admin-cat-q-count');
    totalSel.innerHTML = '';
    for(let i=1; i<=120; i++) {
        const opt = document.createElement('option'); opt.value = i; opt.innerText = `${i} سؤال`; totalSel.appendChild(opt);
    }
    limitSel.innerHTML = '';
    for(let i=1; i<=20; i++) {
        const opt = document.createElement('option'); opt.value = i; opt.innerText = `${i} أسئلة`; limitSel.appendChild(opt);
    }
    const unlim = document.createElement('option'); unlim.value = 999; unlim.innerText = "بدون حد"; limitSel.appendChild(unlim);
    if (catQSel) {
        catQSel.innerHTML = '';
        for(let i=1; i<=20; i++) {
            const opt = document.createElement('option'); opt.value = i; opt.innerText = `${i} سؤال`; catQSel.appendChild(opt);
        }
    }
}

async function loadData() {
    if (!user) return;
    try {
        const quizDocRef = doc(db, 'artifacts', appId, 'users', user.uid, 'quizData', 'main_state');
        const docSnap = await getDoc(quizDocRef);
        if (docSnap.exists()) { Object.assign(gradesData, docSnap.data()); } 
        else { createDefaultData(); }
    } catch (err) { loadLocalData(); }
    normalizeLoadedData();
    refreshView(); renderGradeTabs();
}

async function saveToCloud() {
    if (!user) return;
    try {
        const quizDocRef = doc(db, 'artifacts', appId, 'users', user.uid, 'quizData', 'main_state');
        await setDoc(quizDocRef, gradesData); showToast("✅ تم الحفظ بنجاح!");
    } catch (err) { showToast("❌ خطأ في الحفظ!"); }
}

function createDefaultData() {
    for (let g = 5; g <= 10; g++) {
        gradesData[g] = {
            activeBankIndex: 0,
            banks: [{
                name: "بنك الأسئلة الرئيسي",
                questions: Array.from({length: 120}, (_, i) => ({ id: i + 1, text: "", options: ["", "", "", ""], correct: 0 })),
                openedBoxes: []
            }],
            config: {
                totalQuestions: 60, timerDuration: 30, teamCount: 3, qPerTeam: 5,
                catCounts: [10, 10, 10, 10, 10, 10],
                teams: [
                    { id: 0, name: `فريق أ`, score: 0, answered: 0 },
                    { id: 1, name: `فريق ب`, score: 0, answered: 0 },
                    { id: 2, name: `فريق ج`, score: 0, answered: 0 }
                ],
                activeTeamId: 0, isTieBreaker: false, tieRoundResults: []
            }
        };
    }
}

function loadLocalData() {
    const saved = localStorage.getItem('ramadan_quiz_ultimate_v1');
    if (saved) Object.assign(gradesData, JSON.parse(saved)); else createDefaultData();
    normalizeLoadedData();
}

function saveToStorage() {
    localStorage.setItem('ramadan_quiz_ultimate_v1', JSON.stringify(gradesData));
    if (user) saveToCloud();
}

function getActiveBank() { return gradesData[currentGrade].banks[gradesData[currentGrade].activeBankIndex]; }

function getEligibleTeams() {
    const data = gradesData[currentGrade].config;
    if (data.isTieBreaker) return data.teams;
    const maxScore = Math.max(...data.teams.map(t => t.score));
    return data.teams.filter(team => (team.score + Math.max(0, data.qPerTeam - team.answered) * 10) >= maxScore);
}

function renderGradeTabs() {
    const container = document.getElementById('grade-switcher');
    container.innerHTML = '';
    [5, 6, 7, 8, 9, 10].forEach(g => {
        const tab = document.createElement('div'); tab.id = `tab-${g}`; tab.onclick = () => window.switchGrade(g);
        tab.className = `grade-tab ${g === currentGrade ? 'active' : ''} p-3 md:p-4 rounded-2xl flex flex-col items-center min-w-[70px] md:min-w-[90px] shadow-xl`;
        tab.innerHTML = `<span class="text-3xl md:text-4xl">${gradeIcons[g]}</span><span class="text-[10px] md:text-sm mt-2 font-black text-white">صف ${g}</span>`;
        container.appendChild(tab);
    });
}

// --- GLOBAL EXPORTS ---
window.gradesData = gradesData;
window.currentGrade = currentGrade;
window.getActiveBank = getActiveBank;

window.switchGrade = (gradeNum) => {
    currentGrade = gradeNum; window.currentGrade = gradeNum;
    renderGradeTabs();
    document.getElementById('current-grade-title').innerText = `مسابقة الصف ${gradeNames[gradeNum]}`;
    document.getElementById('grade-icon-main').innerText = gradeIcons[gradeNum];
    refreshView();
}

window.updateTeamName = (idx, val) => { gradesData[currentGrade].config.teams[idx].name = val; }
window.updateQuestionText = (idx, val) => { getActiveBank().questions[idx].text = val; }
window.updateOptionText = (qIdx, optIdx, val) => { getActiveBank().questions[qIdx].options[optIdx] = val; }
window.updateCorrectOption = (qIdx, optIdx) => { getActiveBank().questions[qIdx].correct = optIdx; }

// --- FIXED RESET SESSION ---
window.resetSession = async () => {
    const data = gradesData[currentGrade];
    const bank = getActiveBank();
    
    // 1. Stop any timers
    clearInterval(timerInterval);
    if (interactionTimeout) {
        clearTimeout(interactionTimeout);
        interactionTimeout = null;
    }

    // 2. Reset points and counters
    data.config.teams.forEach(team => { team.score = 0; team.answered = 0; });
    data.config.activeTeamId = 0;
    data.config.isTieBreaker = false;
    data.config.tieRoundResults = [];
    bank.openedBoxes = [];

    // 3. Close ALL Modals explicitly to return to Dashboard
    document.getElementById('winner-modal').classList.add('hidden');
    document.getElementById('question-modal').classList.add('hidden');
    document.getElementById('admin-panel').classList.add('hidden');

    // 4. Save and Update UI
    saveToStorage();
    refreshView();
    showToast("🏁 بدأت دورة جديدة!");
};

function refreshView() {
    const data = gradesData[currentGrade]; if (!data) return;
    document.getElementById('tie-breaker-indicator').classList.toggle('hidden', !data.config.isTieBreaker);
    renderTeams(); renderBoxes(); updateAdminPanel();
}

function renderTeams() {
    const data = gradesData[currentGrade].config;
    const board = document.getElementById('teams-board');
    const selector = document.getElementById('active-team-selector');
    board.innerHTML = ''; selector.innerHTML = '';
    const eligibleIds = getEligibleTeams().map(t => t.id);

    data.teams.forEach(team => {
        const isActive = team.id === data.activeTeamId;
        const isEligible = eligibleIds.includes(team.id);
        const card = document.createElement('div');
        card.className = `p-4 md:p-6 rounded-2xl md:rounded-[2.5rem] border-4 transition-all flex flex-col items-center team-card shadow-xl ${isActive ? 'team-active scale-105' : 'border-sky-300'} ${!isEligible ? 'team-excluded' : ''}`;
        card.innerHTML = `<span class="font-black mb-1 text-sm md:text-lg ${isActive ? 'text-black' : 'text-sky-100'}">نقاط ${team.name}</span>
            <span class="text-4xl md:text-6xl font-black ${isActive ? 'text-white' : 'text-fbbf24'}">${team.score}</span>
            <span class="mt-2 md:mt-3 text-xs md:text-lg font-black ${isActive ? 'text-black' : 'text-white'}">${team.name}</span>
            <div class="mt-3 md:mt-4 px-3 py-1 rounded-full bg-sky-900 text-[9px] md:text-xs font-black text-white border border-fbbf24">
                ${!isEligible ? '❌ مستبعد' : (data.isTieBreaker ? 'جولة الحسم ⚡' : `الأسئلة: ${team.answered}/${data.qPerTeam === 999 ? '∞' : data.qPerTeam}`)}
            </div>`;
        board.appendChild(card);
        if (isEligible) {
            const opt = document.createElement('option'); opt.value = team.id; opt.innerText = team.name; opt.selected = isActive;
            selector.appendChild(opt);
        }
    });
}

function renderBoxes() {
    const container = document.getElementById('boxes-container');
    const bank = getActiveBank();
    const config = gradesData[currentGrade].config;
    syncTotalQuestionsFromCategories(config);
    container.innerHTML = '';
    for (let i = 0; i < config.totalQuestions; i++) {
        const q = bank.questions[i]; if (!q) break;
        const box = document.createElement('div');
        box.className = `box-card cursor-pointer rounded-xl md:rounded-[2rem] p-4 md:p-6 flex items-center justify-center shadow-xl ${bank.openedBoxes.includes(q.id) ? 'box-opened' : ''}`;
        box.onclick = () => window.openQuestion(q.id);
        box.innerHTML = `<span class="text-2xl md:text-4xl font-black text-white">${q.id}</span>`;
        container.appendChild(box);
    }
}

window.openQuestion = (id) => {
    const data = gradesData[currentGrade];
    const activeTeam = data.config.teams.find(t => t.id === data.config.activeTeamId);
    if (!data.config.isTieBreaker && activeTeam.answered >= data.config.qPerTeam) return;
    const q = getActiveBank().questions.find(item => item.id === id);
    document.getElementById('modal-team-turn').innerText = `دور: ${activeTeam.name}`;
    document.getElementById('modal-question-title').innerText = q.text || `سؤال الصندوق رقم ${id}`;
    const cont = document.getElementById('options-container');
    const feedback = document.getElementById('feedback');
    feedback.classList.add('hidden'); cont.innerHTML = '';
    q.options.forEach((opt, idx) => {
        const btn = document.createElement('button');
        btn.className = "w-full p-6 md:p-8 rounded-2xl md:rounded-[2.5rem] border-4 border-sky-300 text-right text-xl md:text-2xl font-black transition bg-sky-900 text-white hover:bg-fbbf24 hover:text-black shadow-xl";
        btn.innerText = opt || `خيار ${idx + 1}`;
        btn.onclick = () => window.checkAnswer(id, idx, btn);
        cont.appendChild(btn);
    });
    document.getElementById('question-modal').classList.remove('hidden');
    startTimer(id);
}

function startTimer(qId) {
    clearInterval(timerInterval);
    timeLeft = gradesData[currentGrade].config.timerDuration;
    const bar = document.getElementById('timer-bar');
    const txt = document.getElementById('modal-timer-text');
    const glow = document.getElementById('timer-glow');
    const tick = () => {
        const perc = (timeLeft / gradesData[currentGrade].config.timerDuration) * 100;
        bar.style.width = perc + "%";
        bar.className = `h-full ${timeLeft <= 10 ? 'bg-red-600' : 'bg-fbbf24'} w-full transition-all duration-1000`;
        txt.innerText = `00:${timeLeft.toString().padStart(2, '0')}`;
        if (timeLeft <= 10) { txt.classList.add('timer-warning'); glow.style.opacity = "1"; } else { txt.classList.remove('timer-warning'); glow.style.opacity = "0"; }
        if (timeLeft <= 0) { clearInterval(timerInterval); playSound('wrong'); handleTimeOut(qId); }
        timeLeft--;
    };
    tick(); timerInterval = setInterval(tick, 1000);
}

function handleTimeOut(qId) {
    const feedback = document.getElementById('feedback');
    document.querySelectorAll('#options-container button').forEach(b => b.disabled = true);
    feedback.innerText = "⌛ انتهى الوقت!";
    feedback.className = "mt-10 text-3xl font-black text-red-500 bg-sky-950 p-6 rounded-[2rem] block border-4 border-red-500 shadow-2xl";
    getActiveBank().openedBoxes.push(qId);
    const team = gradesData[currentGrade].config.teams.find(t => t.id === gradesData[currentGrade].config.activeTeamId);
    team.answered++;
    if (gradesData[currentGrade].config.isTieBreaker) gradesData[currentGrade].config.tieRoundResults.push({teamId: team.id, correct: false});
    saveToStorage(); renderTeams();
    if (interactionTimeout) clearTimeout(interactionTimeout);
    interactionTimeout = setTimeout(() => { finishInteraction(); }, 4000);
}

window.checkAnswer = (qId, selectedIdx, btn) => {
    clearInterval(timerInterval);
    const data = gradesData[currentGrade];
    const bank = getActiveBank();
    const q = bank.questions.find(item => item.id === qId);
    const feedback = document.getElementById('feedback');
    document.querySelectorAll('#options-container button').forEach(b => b.disabled = true);
    const team = data.config.teams.find(t => t.id === data.config.activeTeamId);
    team.answered++;
    
    let isCorrect = (selectedIdx === q.correct);
    if (isCorrect) {
        playSound('correct');
        btn.className = "w-full p-6 md:p-8 rounded-[2.5rem] border-8 border-green-400 text-right text-2xl font-black bg-green-500 text-white scale-105 shadow-2xl";
        feedback.innerText = "✨ إجابة صحيحة!";
        feedback.className = "mt-10 text-3xl font-black text-green-400 bg-sky-950 p-6 rounded-[2rem] block border-8 border-green-500 shadow-2xl";
        team.score += 10;
    } else {
        playSound('wrong');
        btn.className = "w-full p-6 md:p-8 rounded-[2.5rem] border-8 border-red-500 text-right text-2xl font-black bg-red-600 text-white shadow-2xl";
        document.querySelectorAll('#options-container button')[q.correct].className = "w-full p-6 md:p-8 rounded-[2.5rem] border-8 border-green-400 text-right text-2xl font-black bg-green-500 text-white scale-105 shadow-2xl";
        feedback.innerText = "❌ إجابة خاطئة!";
        feedback.className = "mt-10 text-3xl font-black text-red-700 bg-sky-950 p-6 rounded-[2rem] block border-8 border-red-100 shadow-2xl";
    }
    if (data.config.isTieBreaker) data.config.tieRoundResults.push({teamId: team.id, correct: isCorrect});
    bank.openedBoxes.push(qId);
    renderTeams(); saveToStorage();
    if (interactionTimeout) clearTimeout(interactionTimeout);
    interactionTimeout = setTimeout(() => { finishInteraction(); }, 4000);
}

function finishInteraction() {
    const data = gradesData[currentGrade];
    const eligible = getEligibleTeams();
    if (data.config.isTieBreaker && data.config.tieRoundResults.length === data.config.teams.length) {
        const winners = data.config.tieRoundResults.filter(r => r.correct);
        if (winners.length === 1) { 
            data.config.teams = data.config.teams.filter(t => t.id === winners[0].teamId); 
            window.endCompetition(); return; 
        } else if (winners.length > 1) { 
            data.config.teams = data.config.teams.filter(t => winners.some(w => w.teamId === t.id)); 
            data.config.tieRoundResults = []; 
        } else { data.config.tieRoundResults = []; }
    }
    const qLimit = data.config.qPerTeam;
    const allFinished = data.config.teams.every(t => t.answered >= qLimit || !eligible.map(e => e.id).includes(t.id));
    if (allFinished && !data.config.isTieBreaker) {
        const max = Math.max(...data.config.teams.map(t => t.score));
        const top = data.config.teams.filter(t => t.score === max);
        if (top.length > 1) {
            data.config.isTieBreaker = true; data.config.teams = top; data.config.activeTeamId = top[0].id;
            data.config.tieRoundResults = []; refreshView(); showToast("⚡ بدأت جولة الحسم تلقائياً!");
            closeModal(); renderBoxes(); return;
        } else { window.endCompetition(); return; }
    }
    if (eligible.length === 1 && !data.config.isTieBreaker) { window.endCompetition(); } 
    else { window.rotateTeam(); closeModal(); renderBoxes(); }
}

window.rotateTeam = () => {
    const data = gradesData[currentGrade].config;
    const eligibleTeams = getEligibleTeams();
    if (eligibleTeams.length <= 1) return;
    let currIdx = data.teams.findIndex(t => t.id === data.activeTeamId);
    for (let i = 1; i <= data.teams.length; i++) {
        let nextIdx = (currIdx + i) % data.teams.length;
        let candidate = data.teams[nextIdx];
        if (eligibleTeams.some(et => et.id === candidate.id)) {
            data.activeTeamId = candidate.id; break;
        }
    }
    renderTeams(); saveToStorage();
}

function closeModal() {
    clearInterval(timerInterval);
    document.getElementById('question-modal').classList.add('hidden');
    document.getElementById('modal-timer-text').classList.remove('timer-warning');
    document.getElementById('timer-glow').style.opacity = "0";
}

window.endCompetition = () => {
    const data = gradesData[currentGrade];
    const max = Math.max(...data.config.teams.map(t => t.score));
    const top = data.config.teams.filter(t => t.score === max);
    if (top.length > 1 && !data.config.isTieBreaker) {
        data.config.isTieBreaker = true; data.config.teams = top; data.config.activeTeamId = top[0].id;
        refreshView(); return;
    }
    let win = data.config.teams.reduce((prev, current) => (prev.score > current.score) ? prev : current);
    document.getElementById('winner-name').innerText = win.name;
    document.getElementById('winner-score').innerText = `بمجموع ${win.score} نقطة`;
    document.getElementById('winner-modal').classList.remove('hidden');
}

window.toggleAdmin = () => { const p = document.getElementById('admin-panel'); p.classList.toggle('hidden'); if(!p.classList.contains('hidden')) updateAdminPanel(); }

window.addNewBank = () => {
    const name = prompt("اسم بنك الأسئلة:"); if (!name) return;
    gradesData[currentGrade].banks.push({ name: name, questions: Array.from({length: 120}, (_, i) => ({ id: i + 1, text: "", options: ["", "", "", ""], correct: 0 })), openedBoxes: [] });
    saveToStorage(); updateAdminPanel();
}

window.selectBank = (idx) => { gradesData[currentGrade].activeBankIndex = idx; saveToStorage(); refreshView(); }

window.exportCurrentBank = () => {
    const bank = getActiveBank();
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(bank));
    const dl = document.createElement('a'); dl.setAttribute("href", dataStr); dl.setAttribute("download", `${bank.name}.json`); dl.click();
}

window.addOneQuestion = () => {
    const b = getActiveBank(); b.questions.push({ id: b.questions.length + 1, text: "", options: ["", "", "", ""], correct: 0 });
    updateAdminPanel();
}

window.deleteMultipleQuestions = () => {
    const count = parseInt(document.getElementById('delete-count')?.value, 10);
    if (Number.isNaN(count) || count < 1) return;
    const config = gradesData[currentGrade].config;
    const catCounts = ensureCategoryCounts(config);
    const currentCount = catCounts[currentAdminCategory] || 1;
    const nextCount = Math.max(1, currentCount - count);
    if (!confirm(`حذف ${count} من أسئلة المحور الحالي؟`)) return;
    catCounts[currentAdminCategory] = nextCount;
    syncTotalQuestionsFromCategories(config);
    saveToStorage();
    updateAdminPanel();
    renderBoxes();
}

window.saveToCloud = saveToCloud;

window.handleTeamCountChange = (val) => {
    const count = parseInt(val); const data = gradesData[currentGrade].config; const newTeams = [];
    for (let i = 0; i < count; i++) { newTeams.push({ id: i, name: data.teams[i] ? data.teams[i].name : `فريق ${i+1}`, score: 0, answered: 0 }); }
    data.teams = newTeams; data.teamCount = count; updateAdminPanel();
}

window.saveAllSettings = () => {
    const data = gradesData[currentGrade];
    data.config.timerDuration = parseInt(document.getElementById('admin-timer-select').value);
    data.config.qPerTeam = parseInt(document.getElementById('admin-q-limit').value);
    syncTotalQuestionsFromCategories(data.config);
    saveToStorage(); window.toggleAdmin(); refreshView();
}

window.changeAdminCategory = (val) => {
    const idx = parseInt(val, 10);
    if (Number.isNaN(idx) || idx < 0 || idx >= categories.length) return;
    currentAdminCategory = idx;
    updateAdminPanel();
}

window.handleIndividualCatCountChange = (val) => {
    const count = parseInt(val, 10);
    const config = gradesData[currentGrade].config;
    const catCounts = ensureCategoryCounts(config);
    catCounts[currentAdminCategory] = Number.isNaN(count) ? 20 : Math.min(20, Math.max(1, count));
    syncTotalQuestionsFromCategories(config);
    saveToStorage();
    updateAdminPanel();
    renderBoxes();
}

function updateAdminPanel() {
    const data = gradesData[currentGrade]; const bank = getActiveBank(); if(!data || !bank) return;
    const catCounts = ensureCategoryCounts(data.config);
    syncTotalQuestionsFromCategories(data.config);
    document.getElementById('admin-grade-label').innerText = `صف ${gradeNames[currentGrade]}`;
    document.getElementById('admin-total-questions').value = data.config.totalQuestions || 60;
    document.getElementById('admin-timer-select').value = data.config.timerDuration;
    document.getElementById('admin-teams-count').value = data.config.teamCount;
    document.getElementById('admin-q-limit').value = data.config.qPerTeam || 5;
    const catSel = document.getElementById('admin-category-select');
    if (catSel) {
        if (!catSel.options.length) {
            categories.forEach((name, idx) => {
                const opt = document.createElement('option');
                opt.value = idx;
                opt.innerText = name;
                catSel.appendChild(opt);
            });
        }
        catSel.value = String(currentAdminCategory);
    }
    const catCountSel = document.getElementById('admin-cat-q-count');
    if (catCountSel) catCountSel.value = String(catCounts[currentAdminCategory] || 20);
    const bl = document.getElementById('banks-list'); bl.innerHTML = '';
    data.banks.forEach((b, i) => {
        const btn = document.createElement('button'); btn.className = `p-3 rounded-xl font-bold border-2 transition ${i === data.activeBankIndex ? 'active bg-fbbf24 text-black border-white' : 'bg-sky-800 text-white'}`;
        btn.innerText = b.name; btn.onclick = () => window.selectBank(i); bl.appendChild(btn);
    });
    const tcont = document.getElementById('team-names-inputs'); tcont.innerHTML = '';
    data.config.teams.forEach((team, idx) => {
        const div = document.createElement('div'); div.innerHTML = `<label class="text-lg text-fbbf24 font-black">فريق ${idx+1}:</label>
            <input type="text" value="${team.name}" class="w-full vibrant-input p-3 rounded-xl mt-1 outline-none" onchange="window.updateTeamName(${idx}, this.value)">`;
        tcont.appendChild(div);
    });
    const qList = document.getElementById('admin-questions-list'); qList.innerHTML = '';
    const start = currentAdminCategory * 20;
    const end = start + (catCounts[currentAdminCategory] || 20);
    for (let i = start; i < end; i++) {
        const q = bank.questions[i];
        if (!q) break;
        const qDiv = document.createElement('div'); qDiv.className = "bg-sky-950/40 p-6 rounded-[2rem] border-2 border-sky-300 shadow-xl";
        qDiv.innerHTML = `<div class="mb-4"><label class="block text-fbbf24 font-black mb-2 text-xl underline">سؤال المحور رقم ${(i - start) + 1}:</label>
            <input type="text" value="${q.text}" class="w-full vibrant-input p-4 rounded-xl outline-none" onchange="window.updateQuestionText(${i}, this.value)"></div>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                ${q.options.map((opt, oIdx) => `
                    <div class="flex items-center gap-3 bg-sky-900/60 p-3 rounded-xl border border-sky-300">
                        <input type="radio" name="correct_${i}" ${q.correct === oIdx ? 'checked' : ''} onchange="window.updateCorrectOption(${i}, ${oIdx})" class="w-6 h-6 accent-fbbf24">
                        <input type="text" value="${opt}" class="w-full bg-transparent border-none font-black text-white outline-none" onchange="window.updateOptionText(${i}, ${oIdx}, this.value)">
                    </div>`).join('')}
            </div>`;
        qList.appendChild(qDiv);
    }
}

window.changeActiveTeam = () => { gradesData[currentGrade].config.activeTeamId = parseInt(document.getElementById('active-team-selector').value); renderTeams(); saveToStorage(); }
function showToast(msg) {
    const t = document.createElement('div'); t.className = "fixed bottom-10 left-1/2 -translate-x-1/2 bg-sky-900 text-white px-10 py-5 rounded-2xl font-black text-2xl shadow-2xl border-4 border-fbbf24 z-[100]";
    t.innerText = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 3000);
}
window.onload = initializeFirebase;