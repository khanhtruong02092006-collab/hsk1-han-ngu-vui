/**
 * Hán Ngữ Vui — Core Application Logic (Pure Vanilla JS)
 * Bao gồm:
 * 1. Lưu trữ tiến độ học (localStorage): từ đã thuộc, cần ôn, XP, Streak, Huy hiệu
 * 2. Bộ phân tách âm tiết & tô màu thanh điệu Pinyin tự động
 * 3. Phát âm tiếng Trung chuẩn bản xứ (Web Speech API zh-CN: tốc độ thường & chậm 0.7x)
 * 4. Hiệu ứng âm thanh phản hồi nhẹ nhàng (Web Audio API) & Pháo giấy (Confetti)
 * 5. Các chế độ học: Dashboard, Flashcard 3D, Tập viết Hanzi Writer, Trắc nghiệm, Ghép thẻ
 */

(function () {
  "use strict";

  const STORAGE_KEY = "han_ngu_vui_hsk1_v1";
  const TOPICS = window.HSK_TOPICS || [];
  const VOCAB = window.HSK_VOCAB || [];

  // ==================== 1. TRẠNG THÁI & LƯU TRỮ (LOCALSTORAGE) ====================
  const defaultState = {
    learnedIds: [],
    reviewIds: [],
    xp: 0,
    streak: 1,
    lastActiveDate: null,
    earnedBadges: [],
    soundEnabled: true,
    lastTopicId: 1
  };

  let state = loadState();

  function getTodayStr() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        const fresh = { ...defaultState, lastActiveDate: getTodayStr() };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
        return fresh;
      }
      const parsed = JSON.parse(raw);
      const merged = { ...defaultState, ...parsed };
      updateStreakOnLoad(merged);
      return merged;
    } catch {
      return { ...defaultState, lastActiveDate: getTodayStr() };
    }
  }

  function updateStreakOnLoad(s) {
    const today = getTodayStr();
    if (!s.lastActiveDate) {
      s.lastActiveDate = today;
      s.streak = 1;
      return;
    }
    if (s.lastActiveDate === today) return;

    const prev = new Date(s.lastActiveDate + "T00:00:00");
    const curr = new Date(today + "T00:00:00");
    const diffDays = Math.round((curr - prev) / (1000 * 60 * 60 * 24));

    if (diffDays === 1) {
      s.streak = (s.streak || 0) + 1;
    } else if (diffDays > 1) {
      s.streak = 1;
    }
    s.lastActiveDate = today;
  }

  function saveState() {
    try {
      state.lastActiveDate = getTodayStr();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Bỏ qua nếu trình duyệt chặn localStorage
    }
  }

  function addXP(amount, reasonText) {
    state.xp += amount;
    saveState();
    renderNavStats();
    if (reasonText) {
      showToast(`⭐ +${amount} XP · ${reasonText}`, "xp");
    }
  }

  function getWordStatus(id) {
    if (state.learnedIds.includes(id)) return "learned";
    if (state.reviewIds.includes(id)) return "review";
    return "new";
  }

  function setWordStatus(id, status) {
    const wasLearned = state.learnedIds.includes(id);
    state.learnedIds = state.learnedIds.filter((x) => x !== id);
    state.reviewIds = state.reviewIds.filter((x) => x !== id);

    if (status === "learned") {
      state.learnedIds.push(id);
      if (!wasLearned) {
        addXP(10, "Thuộc thêm từ mới!");
        playSound("correct");
      }
    } else if (status === "review") {
      state.reviewIds.push(id);
      playSound("flip");
    }

    saveState();
    checkTopicBadges();
    renderNavStats();
  }

  function checkTopicBadges() {
    let newlyUnlocked = null;
    TOPICS.forEach((topic) => {
      const words = VOCAB.filter((w) => w.topicId === topic.id);
      const learnedCount = words.filter((w) => state.learnedIds.includes(w.id)).length;
      if (words.length > 0 && learnedCount === words.length) {
        if (!state.earnedBadges.includes(topic.id)) {
          state.earnedBadges.push(topic.id);
          newlyUnlocked = topic;
        }
      }
    });
    if (newlyUnlocked) {
      saveState();
      launchConfetti();
      playSound("complete");
      showToast(`🏆 Mở khóa huy hiệu: ${newlyUnlocked.badgeName}!`, "badge");
    }
  }

  // ==================== 2. TÔ MÀU THANH ĐIỆU PINYIN ====================
  const TONE_MAP = {
    1: /[āēīōūǖĀĒĪŌŪǕ]/,
    2: /[áéíóúǘÁÉÍÓÚǗ]/,
    3: /[ǎěǐǒǔǚǍĚǏǑǓǙ]/,
    4: /[àèìòùǜÀÈÌÒÙǛ]/
  };

  // Bảng nguyên âm có dấu và không dấu để tách âm tiết Pinyin chuẩn xác
  const V = "aāáǎàeēéěèiīíǐìoōóǒòuūúǔùüǖǘǚǜv";
  const PINYIN_SYLLABLE_RE = new RegExp(
    `^(?:zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw])?(?:[${V}]+(?:ng|n|r)?)`,
    "i"
  );

  function detectTone(syllable) {
    if (TONE_MAP[1].test(syllable)) return 1;
    if (TONE_MAP[2].test(syllable)) return 2;
    if (TONE_MAP[3].test(syllable)) return 3;
    if (TONE_MAP[4].test(syllable)) return 4;
    return 5;
  }

  /**
   * Tách một từ Pinyin liền (vd: "diànyǐngyuàn", "zěnmeyàng", "miàntiáor") thành các âm tiết riêng
   */
  function splitPinyinWord(word) {
    const syllables = [];
    let rest = word;

    while (rest.length > 0) {
      // Dấu nháy tách âm tiết (vd: nǚ'ér)
      if (rest[0] === "'") {
        syllables.push("'");
        rest = rest.slice(1);
        continue;
      }

      const match = rest.match(PINYIN_SYLLABLE_RE);
      if (!match || !match[0]) {
        syllables.push(rest[0]);
        rest = rest.slice(1);
        continue;
      }

      let syl = match[0];
      let next = rest.slice(syl.length);

      // Xử lý ranh giới âm tiết có n/g/r đi trước nguyên âm (vd: "piányi", "fāng'àn", "jīnnián", "rènshi", "miàntiáor")
      if (next.length > 0 && new RegExp(`^[${V}]`, "i").test(next[0])) {
        if (syl.endsWith("ng") && syl.length > 2) {
          // Chuyển 'g' sang làm thanh mẫu của âm tiết sau (vd: xīng + ǎ -> xīn + gǎ)
          syl = syl.slice(0, -1);
          next = rest.slice(syl.length);
        } else if ((syl.endsWith("n") || syl.endsWith("r")) && syl.length > 1) {
          // Chuyển 'n' hoặc 'r' sang âm tiết sau (vd: "tāmen" -> tā + men, "nánrén" -> nán + rén)
          syl = syl.slice(0, -1);
          next = rest.slice(syl.length);
        }
      }

      // Xử lý "r" ở cuối âm tiết trước phụ âm không phải nguyên âm (vd: "nánrén" đã tách ở trên, còn "érzi" giữ nguyên "ér", "zhèr" giữ "zhèr")
      if (syl.endsWith("r") && syl.length > 2 && next.length > 0 && !/^[a-z]/i.test(next[0])) {
        // giữ nguyên âm uốn lưỡi (erhua) như zhèr, miàntiáor
      }

      syllables.push(syl);
      rest = next;
    }

    return syllables;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /**
   * Trả về HTML Pinyin đã tô màu theo 4 thanh điệu + thanh nhẹ
   */
  function renderColoredPinyin(pinyinStr) {
    if (!pinyinStr) return "";
    // Tách theo khoảng trắng & dấu câu nhưng giữ nguyên cấu trúc
    const tokens = pinyinStr.split(/(\s+|[.,!?;:/()~—-]+)/);
    const html = tokens
      .map((tok) => {
        if (!tok) return "";
        if (/^(\s+|[.,!?;:/()~—-]+)$/.test(tok)) {
          return escapeHtml(tok);
        }
        const syls = splitPinyinWord(tok);
        return syls
          .map((s) => {
            if (s === "'") return `<span class="tone-5">'</span>`;
            const tone = detectTone(s);
            return `<span class="tone-${tone}">${escapeHtml(s)}</span>`;
          })
          .join("");
      })
      .join("");
    return `<span class="pinyin-colored">${html}</span>`;
  }

  /**
   * Chuẩn hóa chuỗi để tìm kiếm không phân biệt dấu tiếng Việt / dấu Pinyin
   */
  function normalizeText(str) {
    return String(str || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/ü/g, "u")
      .replace(/['’]/g, "")
      .trim();
  }

  // ==================== 3. PHÁT ÂM BẢN XỨ (WEB SPEECH API) ====================
  let zhVoice = null;

  function loadVoices() {
    if (!("speechSynthesis" in window)) return;
    const voices = window.speechSynthesis.getVoices();
    if (!voices.length) return;
    zhVoice =
      voices.find((v) => v.lang === "zh-CN" && /google|microsoft|xiaoxiao|ting-ting/i.test(v.name)) ||
      voices.find((v) => v.lang === "zh-CN") ||
      voices.find((v) => v.lang.startsWith("zh")) ||
      null;
  }

  if ("speechSynthesis" in window) {
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }

  function speakChinese(text, rate = 1.0) {
    if (!("speechSynthesis" in window)) {
      showToast("Trình duyệt của bạn chưa hỗ trợ đọc giọng nói.", "");
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "zh-CN";
    utter.rate = rate;
    if (zhVoice) utter.voice = zhVoice;
    window.speechSynthesis.speak(utter);
  }

  // ==================== 4. ÂM THANH PHẢN HỒI & CONFETTI ====================
  let audioCtx = null;

  function playSound(type) {
    if (!state.soundEnabled) return;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      if (!audioCtx) audioCtx = new AudioContextClass();
      if (audioCtx.state === "suspended") audioCtx.resume();

      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);

      if (type === "correct") {
        osc.type = "sine";
        osc.frequency.setValueAtTime(523.25, now); // C5
        osc.frequency.setValueAtTime(659.25, now + 0.08); // E5
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.start(now);
        osc.stop(now + 0.26);
      } else if (type === "wrong") {
        osc.type = "triangle";
        osc.frequency.setValueAtTime(240, now);
        osc.frequency.setValueAtTime(195, now + 0.1);
        gain.gain.setValueAtTime(0.1, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        osc.start(now);
        osc.stop(now + 0.25);
      } else if (type === "flip") {
        osc.type = "sine";
        osc.frequency.setValueAtTime(420, now);
        gain.gain.setValueAtTime(0.05, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
        osc.start(now);
        osc.stop(now + 0.1);
      } else if (type === "complete") {
        const notes = [523.25, 659.25, 783.99, 1046.5];
        notes.forEach((freq, idx) => {
          const o = audioCtx.createOscillator();
          const g = audioCtx.createGain();
          o.type = "sine";
          o.connect(g);
          g.connect(audioCtx.destination);
          o.frequency.setValueAtTime(freq, now + idx * 0.09);
          g.gain.setValueAtTime(0.11, now + idx * 0.09);
          g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.28);
          o.start(now + idx * 0.09);
          o.stop(now + idx * 0.09 + 0.3);
        });
      }
    } catch {
      // Bỏ qua lỗi âm thanh nếu trình duyệt chưa cho phép
    }
  }

  function launchConfetti() {
    const canvas = document.getElementById("confetti-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const colors = ["#E85D4A", "#1B998B", "#F59E0B", "#2563EB", "#7C3AED", "#10B981"];
    const pieces = Array.from({ length: 95 }, () => ({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * 140,
      w: 7 + Math.random() * 6,
      h: 4 + Math.random() * 5,
      color: colors[Math.floor(Math.random() * colors.length)],
      vx: (Math.random() - 0.5) * 4.5,
      vy: 3 + Math.random() * 4.5,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.22
    }));

    const startTime = performance.now();
    function frame(now) {
      const elapsed = now - startTime;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      pieces.forEach((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.08;
        p.rot += p.vrot;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = Math.max(0, 1 - elapsed / 2600);
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      });

      if (elapsed < 2600) {
        requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    }
    requestAnimationFrame(frame);
  }

  function showToast(message, variant = "") {
    const container = document.getElementById("toast-container");
    if (!container) return;
    const el = document.createElement("div");
    el.className = `toast ${variant ? "toast-" + variant : ""}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 2800);
  }

  // ==================== 5. ĐIỀU HƯỚNG GIỮA CÁC CHẾ ĐỘ ====================
  let currentView = "dashboard";

  function switchView(viewName) {
    currentView = viewName;
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    const target = document.getElementById(`view-${viewName}`);
    if (target) target.classList.add("active");

    document.querySelectorAll(".nav-tab, .mobile-nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });

    // Dừng timer ghép thẻ nếu rời khỏi màn hình ghép thẻ
    if (viewName !== "matching") {
      stopMatchTimer();
    }

    if (viewName === "dashboard") {
      renderDashboard();
    } else if (viewName === "flashcard") {
      renderFlashcard();
    } else if (viewName === "writing") {
      initWritingIfNeeded();
    } else if (viewName === "quiz") {
      if (!quizState.questions.length) startQuiz();
    } else if (viewName === "matching") {
      if (!matchState.cards.length) startMatchingGame();
    }

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderNavStats() {
    document.getElementById("stat-streak").textContent = state.streak;
    document.getElementById("stat-xp").textContent = state.xp;
    document.getElementById("badge-count").textContent = state.earnedBadges.length;
    document.getElementById("btn-sound-toggle").textContent = state.soundEnabled ? "🔊" : "🔇";
  }

  // ==================== 6. TRANG TỔNG QUAN (DASHBOARD) ====================
  let dashboardFilter = "all";
  let dashboardSearch = "";

  function renderDashboard() {
    // Tiến độ tổng
    const total = VOCAB.length;
    const learned = state.learnedIds.length;
    const review = state.reviewIds.length;
    const percent = total ? Math.round((learned / total) * 100) : 0;

    document.getElementById("overall-percent").textContent = `${percent}%`;
    document.getElementById("overall-bar").style.width = `${percent}%`;
    document.getElementById("overall-learned").textContent = learned;
    document.getElementById("overall-review").textContent = review;
    document.getElementById("overall-total").textContent = total;

    // Lưới 8 chủ đề
    const grid = document.getElementById("topics-grid");
    grid.innerHTML = TOPICS.map((topic) => {
      const words = VOCAB.filter((w) => w.topicId === topic.id);
      const done = words.filter((w) => state.learnedIds.includes(w.id)).length;
      const pct = words.length ? Math.round((done / words.length) * 100) : 0;
      const isComplete = pct === 100 && words.length > 0;

      return `
        <article class="topic-card" style="--topic-color: ${topic.color}">
          <div class="topic-card-top">
            <div class="topic-icon-box" aria-hidden="true">${topic.icon}</div>
            ${isComplete ? `<span class="topic-badge-done">${topic.badgeIcon} Hoàn thành</span>` : `<span class="fc-topic-tag">Chủ đề ${topic.id}</span>`}
          </div>
          <div>
            <h3 class="topic-title">${escapeHtml(topic.title)}</h3>
            <p class="topic-subtitle">${escapeHtml(topic.subtitle)}</p>
          </div>
          <div>
            <div class="topic-progress-meta">
              <span>${done} / ${words.length} từ</span>
              <span>${pct}%</span>
            </div>
            <div class="progress-bar-track">
              <div class="progress-bar-fill" style="width: ${pct}%; background: ${topic.color}"></div>
            </div>
          </div>
          <div class="topic-actions">
            <button class="topic-btn-learn" data-open-topic="${topic.id}" type="button">
              🃏 Học ngay
            </button>
            <button class="topic-btn-write" data-write-topic="${topic.id}" type="button" title="Tập viết chủ đề này">
              ✍️
            </button>
          </div>
        </article>
      `;
    }).join("");

    // Gắn sự kiện cho các thẻ chủ đề
    grid.querySelectorAll("[data-open-topic]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openFlashcardTopic(Number(btn.dataset.openTopic));
      });
    });

    grid.querySelectorAll("[data-write-topic]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openWritingTopic(Number(btn.dataset.writeTopic));
      });
    });

    renderSearchAndFilterResults();
  }

  function renderSearchAndFilterResults() {
    const query = normalizeText(dashboardSearch);
    const showResults = query.length > 0 || dashboardFilter !== "all";
    const resultsSection = document.getElementById("search-results-section");
    const topicsSection = document.getElementById("topics-section");
    const clearBtn = document.getElementById("btn-search-clear");

    clearBtn.classList.toggle("hidden", dashboardSearch.length === 0);

    if (!showResults) {
      resultsSection.classList.add("hidden");
      topicsSection.classList.remove("hidden");
      return;
    }

    resultsSection.classList.remove("hidden");
    topicsSection.classList.add("hidden");

    const filtered = VOCAB.filter((w) => {
      const status = getWordStatus(w.id);
      if (dashboardFilter === "learned" && status !== "learned") return false;
      if (dashboardFilter === "review" && status !== "review") return false;
      if (dashboardFilter === "unlearned" && status === "learned") return false;

      if (!query) return true;
      return (
        w.hanzi.includes(dashboardSearch.trim()) ||
        normalizeText(w.pinyin).includes(query) ||
        normalizeText(w.pinyin).replace(/\s+/g, "").includes(query.replace(/\s+/g, "")) ||
        normalizeText(w.meaning).includes(query)
      );
    });

    const titleMap = {
      all: "Kết quả tìm kiếm",
      unlearned: "Từ chưa thuộc",
      review: "Từ cần ôn lại",
      learned: "Từ đã thuộc"
    };
    document.getElementById("search-results-title").textContent = `${titleMap[dashboardFilter]} (${filtered.length} từ)`;

    const resultsGrid = document.getElementById("search-results-grid");
    if (!filtered.length) {
      resultsGrid.innerHTML = `
        <div class="empty-state" style="grid-column: 1/-1; margin: 0;">
          <div class="empty-icon">🔍</div>
          <h3>Không tìm thấy từ vựng phù hợp</h3>
          <p>Thử gõ từ khóa khác (ví dụ: <strong>ni hao</strong>, <strong>cảm ơn</strong>, hoặc <strong>你好</strong>).</p>
        </div>
      `;
      return;
    }

    resultsGrid.innerHTML = filtered
      .map((w) => {
        const status = getWordStatus(w.id);
        const statusLabel = status === "learned" ? "Đã thuộc" : status === "review" ? "Cần ôn" : "Mới";
        const statusClass = status === "learned" ? "status-learned" : status === "review" ? "status-review" : "status-new";
        return `
          <div class="word-mini-card">
            <div class="word-mini-top">
              <span class="word-mini-hanzi">${escapeHtml(w.hanzi)}</span>
              <span class="word-mini-status ${statusClass}">${statusLabel}</span>
            </div>
            <div class="word-mini-pinyin">${renderColoredPinyin(w.pinyin)}</div>
            <div class="word-mini-meaning">${escapeHtml(w.meaning)}</div>
            <div class="word-mini-actions">
              <button class="mini-action-btn" data-mini-speak="${escapeHtml(w.hanzi)}" type="button">🔊 Nghe</button>
              <button class="mini-action-btn" data-mini-fc="${w.id}" type="button">🃏 Thẻ</button>
              <button class="mini-action-btn" data-mini-write="${w.id}" type="button">✍️ Viết</button>
            </div>
          </div>
        `;
      })
      .join("");

    resultsGrid.querySelectorAll("[data-mini-speak]").forEach((btn) => {
      btn.addEventListener("click", () => speakChinese(btn.dataset.miniSpeak, 1.0));
    });
    resultsGrid.querySelectorAll("[data-mini-fc]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const word = VOCAB.find((x) => x.id === btn.dataset.miniFc);
        if (word) openFlashcardWord(word);
      });
    });
    resultsGrid.querySelectorAll("[data-mini-write]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const word = VOCAB.find((x) => x.id === btn.dataset.miniWrite);
        if (word) openWritingWord(word);
      });
    });
  }

  // ==================== 7. CHẾ ĐỘ FLASHCARD 3D ====================
  let fcTopicId = state.lastTopicId || 1;
  let fcFilter = "all";
  let fcDeck = [];
  let fcIndex = 0;

  function populateTopicSelects() {
    const fcSelect = document.getElementById("fc-topic-select");
    const writeSelect = document.getElementById("write-topic-select");
    const quizSelect = document.getElementById("quiz-topic-select");
    const matchSelect = document.getElementById("match-topic-select");

    const topicOptions = TOPICS.map(
      (t) => `<option value="${t.id}">${t.icon} Chủ đề ${t.id}: ${escapeHtml(t.title)}</option>`
    ).join("");

    fcSelect.innerHTML = `<option value="0">📚 Tất cả 8 chủ đề</option>${topicOptions}`;
    writeSelect.innerHTML = topicOptions;
    quizSelect.innerHTML = `<option value="0">🌟 Tất cả 8 chủ đề</option>${topicOptions}`;
    matchSelect.innerHTML = `<option value="0">🌟 Tất cả 8 chủ đề</option>${topicOptions}`;

    fcSelect.value = String(fcTopicId);
    writeSelect.value = String(fcTopicId || 1);
  }

  function buildFlashcardDeck(keepWordId = null) {
    let list = fcTopicId === 0 ? [...VOCAB] : VOCAB.filter((w) => w.topicId === fcTopicId);
    if (fcFilter === "learned") {
      list = list.filter((w) => getWordStatus(w.id) === "learned");
    } else if (fcFilter === "review") {
      list = list.filter((w) => getWordStatus(w.id) === "review");
    } else if (fcFilter === "unlearned") {
      list = list.filter((w) => getWordStatus(w.id) !== "learned");
    }

    fcDeck = list;
    if (keepWordId) {
      const idx = fcDeck.findIndex((w) => w.id === keepWordId);
      fcIndex = idx >= 0 ? idx : 0;
    } else {
      fcIndex = 0;
    }
  }

  function openFlashcardTopic(topicId) {
    fcTopicId = topicId;
    state.lastTopicId = topicId;
    saveState();
    fcFilter = "all";
    document.getElementById("fc-topic-select").value = String(topicId);
    document.getElementById("fc-filter-select").value = "all";
    buildFlashcardDeck();
    switchView("flashcard");
  }

  function openFlashcardWord(word) {
    fcTopicId = word.topicId;
    state.lastTopicId = word.topicId;
    saveState();
    fcFilter = "all";
    document.getElementById("fc-topic-select").value = String(word.topicId);
    document.getElementById("fc-filter-select").value = "all";
    buildFlashcardDeck(word.id);
    switchView("flashcard");
  }

  function renderFlashcard() {
    const stage = document.getElementById("fc-stage");
    const empty = document.getElementById("fc-empty-state");
    const cardEl = document.getElementById("flashcard");

    cardEl.classList.remove("is-flipped");

    if (!fcDeck.length) {
      stage.classList.add("hidden");
      empty.classList.remove("hidden");
      document.getElementById("fc-counter").textContent = "0 / 0";
      document.getElementById("fc-progress-bar").style.width = "0%";
      return;
    }

    stage.classList.remove("hidden");
    empty.classList.add("hidden");

    if (fcIndex >= fcDeck.length) fcIndex = fcDeck.length - 1;
    if (fcIndex < 0) fcIndex = 0;

    const word = fcDeck[fcIndex];
    const topic = TOPICS.find((t) => t.id === word.topicId);
    const status = getWordStatus(word.id);

    document.getElementById("fc-counter").textContent = `${fcIndex + 1} / ${fcDeck.length}`;
    document.getElementById("fc-progress-bar").style.width = `${Math.round(((fcIndex + 1) / fcDeck.length) * 100)}%`;

    document.getElementById("fc-topic-tag").textContent = topic ? `${topic.icon} ${topic.title}` : `Chủ đề ${word.topicId}`;

    const statusTag = document.getElementById("fc-status-tag");
    if (status === "learned") {
      statusTag.textContent = "✅ Đã thuộc";
      statusTag.className = "fc-status-tag status-learned";
    } else if (status === "review") {
      statusTag.textContent = "🔄 Cần ôn lại";
      statusTag.className = "fc-status-tag status-review";
    } else {
      statusTag.textContent = "✨ Từ mới";
      statusTag.className = "fc-status-tag status-new";
    }

    // Ghi chú cặp đối nghĩa / nhóm liên tưởng
    const pairFront = document.getElementById("fc-pair-front");
    const pairBack = document.getElementById("fc-pair-back");
    if (word.pairNote) {
      pairFront.textContent = `🔗 ${word.pairNote}`;
      pairBack.textContent = `🔗 ${word.pairNote}`;
      pairFront.classList.remove("hidden");
      pairBack.classList.remove("hidden");
    } else {
      pairFront.classList.add("hidden");
      pairBack.classList.add("hidden");
    }

    document.getElementById("fc-hanzi").textContent = word.hanzi;
    document.getElementById("fc-hanzi-back").textContent = word.hanzi;
    document.getElementById("fc-pinyin").innerHTML = renderColoredPinyin(word.pinyin);
    document.getElementById("fc-meaning").textContent = word.meaning;

    document.getElementById("fc-ex-hanzi").textContent = word.example.hanzi;
    document.getElementById("fc-ex-pinyin").innerHTML = renderColoredPinyin(word.example.pinyin);
    document.getElementById("fc-ex-meaning").textContent = word.example.meaning;
  }

  function flipFlashcard() {
    const cardEl = document.getElementById("flashcard");
    cardEl.classList.toggle("is-flipped");
    playSound("flip");
  }

  function stepFlashcard(delta) {
    if (!fcDeck.length) return;
    fcIndex = (fcIndex + delta + fcDeck.length) % fcDeck.length;
    renderFlashcard();
  }

  // ==================== 8. TẬP VIẾT CHỮ HÁN (HANZI WRITER) ====================
  let writeTopicId = 1;
  let writeCurrentWord = VOCAB[0];
  let writeCurrentChar = VOCAB[0].hanzi[0];
  let writerInstance = null;
  let outlineVisible = true;
  let writingInitialized = false;

  function initWritingIfNeeded() {
    if (!writingInitialized) {
      writingInitialized = true;
      renderWritingStrip();
      selectWritingWord(writeCurrentWord);
    }
  }

  function openWritingTopic(topicId) {
    writeTopicId = topicId;
    document.getElementById("write-topic-select").value = String(topicId);
    const words = VOCAB.filter((w) => w.topicId === topicId);
    writeCurrentWord = words[0] || VOCAB[0];
    writingInitialized = true;
    switchView("writing");
    renderWritingStrip();
    selectWritingWord(writeCurrentWord);
  }

  function openWritingWord(word) {
    writeTopicId = word.topicId;
    document.getElementById("write-topic-select").value = String(word.topicId);
    writeCurrentWord = word;
    writingInitialized = true;
    switchView("writing");
    renderWritingStrip();
    selectWritingWord(word);
  }

  function renderWritingStrip() {
    const words = VOCAB.filter((w) => w.topicId === writeTopicId);
    const strip = document.getElementById("write-word-strip");
    strip.innerHTML = words
      .map(
        (w) => `
        <button class="word-pill ${w.id === writeCurrentWord.id ? "active" : ""}" data-w-id="${w.id}" type="button">
          <span class="zh">${escapeHtml(w.hanzi)}</span>
          <span>${escapeHtml(w.meaning.split(",")[0])}</span>
        </button>
      `
      )
      .join("");

    strip.querySelectorAll("[data-w-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = VOCAB.find((x) => x.id === btn.dataset.wId);
        if (found) {
          selectWritingWord(found);
          strip.querySelectorAll(".word-pill").forEach((p) => p.classList.toggle("active", p.dataset.wId === found.id));
        }
      });
    });
  }

  function selectWritingWord(word) {
    writeCurrentWord = word;
    document.getElementById("write-word-hanzi").textContent = word.hanzi;
    document.getElementById("write-word-pinyin").innerHTML = renderColoredPinyin(word.pinyin);
    document.getElementById("write-word-meaning").textContent = word.meaning;

    // Tách từng chữ Hán (bỏ dấu câu nếu có)
    const chars = Array.from(word.hanzi).filter((ch) => /[\u4e00-\u9fff]/.test(ch));
    const tabsEl = document.getElementById("write-char-tabs");
    tabsEl.innerHTML = chars
      .map(
        (ch, idx) => `
        <button class="char-tab-btn ${idx === 0 ? "active" : ""}" data-char="${ch}" type="button">${ch}</button>
      `
      )
      .join("");

    tabsEl.querySelectorAll(".char-tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        tabsEl.querySelectorAll(".char-tab-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        loadHanziWriterChar(btn.dataset.char);
      });
    });

    if (chars.length) {
      loadHanziWriterChar(chars[0]);
    }
  }

  function loadHanziWriterChar(char) {
    writeCurrentChar = char;
    const target = document.getElementById("hanzi-writer-target");
    const feedback = document.getElementById("write-feedback");
    target.innerHTML = "";
    outlineVisible = true;
    document.getElementById("btn-write-outline").textContent = "👁️ Ẩn nét mờ";

    if (typeof window.HanziWriter === "undefined") {
      feedback.className = "write-feedback";
      feedback.innerHTML = "⚠️ Cần kết nối Internet để tải dữ liệu nét viết Hanzi Writer.";
      return;
    }

    feedback.className = "write-feedback";
    feedback.innerHTML = `Sẵn sàng tập viết chữ <strong>${char}</strong>! Nhấn <strong>"Xem nét viết"</strong> hoặc <strong>"Tự tập viết"</strong>.`;

    writerInstance = window.HanziWriter.create("hanzi-writer-target", char, {
      width: 280,
      height: 280,
      padding: 18,
      showOutline: true,
      showCharacter: true,
      strokeAnimationSpeed: 1,
      delayBetweenStrokes: 260,
      strokeColor: "#1F2937",
      radicalColor: "#E85D4A",
      outlineColor: "#E2D9CE",
      drawingColor: "#1B998B",
      drawingWidth: 16,
      highlightColor: "#F59E0B"
    });
  }

  function startWritingQuiz() {
    if (!writerInstance) return;
    const feedback = document.getElementById("write-feedback");
    feedback.className = "write-feedback";
    feedback.innerHTML = `✍️ Hãy tô từng nét chữ <strong>${writeCurrentChar}</strong> theo đúng thứ tự nhé!`;

    writerInstance.quiz({
      onMistake: function () {
        playSound("wrong");
        feedback.className = "write-feedback";
        feedback.innerHTML = `Chưa đúng nét rồi, thử lại nhé! (Gợi ý sẽ nhấp nháy nếu sai 2 lần)`;
      },
      onCorrectStroke: function (strokeData) {
        playSound("flip");
        feedback.className = "write-feedback";
        feedback.innerHTML = `Tốt lắm! Đã viết nét ${strokeData.strokeNum + 1} · Còn ${strokeData.strokesRemaining} nét.`;
      },
      onComplete: function () {
        playSound("complete");
        feedback.className = "write-feedback success";
        feedback.innerHTML = `🎉 Tuyệt vời! Bạn đã viết chuẩn chữ <strong>${writeCurrentChar}</strong> (+15 XP)!`;
        addXP(15, `Viết chuẩn chữ ${writeCurrentChar}`);
      }
    });
  }

  // ==================== 9. TRẮC NGHIỆM NHANH (QUIZ) ====================
  const quizState = {
    topicId: 0,
    questions: [],
    currentIndex: 0,
    score: 0,
    answered: false
  };

  function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function startQuiz() {
    const pool = quizState.topicId === 0 ? VOCAB : VOCAB.filter((w) => w.topicId === quizState.topicId);
    const chosen = shuffleArray(pool).slice(0, Math.min(10, pool.length));
    const types = ["hanzi-to-meaning", "audio-to-meaning", "hanzi-to-pinyin"];

    quizState.questions = chosen.map((word, idx) => {
      const type = types[idx % types.length];
      // Chọn 3 đáp án nhiễu không trùng nghĩa / pinyin
      const distractors = shuffleArray(
        pool.filter((w) => w.id !== word.id && w.meaning !== word.meaning && w.pinyin !== word.pinyin)
      ).slice(0, 3);
      const options = shuffleArray([word, ...distractors]);
      return { word, type, options };
    });

    quizState.currentIndex = 0;
    quizState.score = 0;
    quizState.answered = false;

    document.getElementById("quiz-container").classList.remove("hidden");
    document.getElementById("quiz-summary").classList.add("hidden");
    renderQuizQuestion();
  }

  function renderQuizQuestion() {
    const q = quizState.questions[quizState.currentIndex];
    if (!q) return;
    quizState.answered = false;

    const total = quizState.questions.length;
    document.getElementById("quiz-progress-text").textContent = `Câu ${quizState.currentIndex + 1} / ${total}`;
    document.getElementById("quiz-progress-bar").style.width = `${Math.round(((quizState.currentIndex + 1) / total) * 100)}%`;
    document.getElementById("quiz-score").textContent = quizState.score;

    const badge = document.getElementById("quiz-type-badge");
    const prompt = document.getElementById("quiz-prompt");
    const optionsEl = document.getElementById("quiz-options");
    const feedbackBar = document.getElementById("quiz-feedback-bar");
    feedbackBar.classList.add("hidden");

    if (q.type === "audio-to-meaning") {
      badge.textContent = "🔊 Nghe phát âm & chọn nghĩa tiếng Việt";
      prompt.innerHTML = `
        <div class="fc-audio-row">
          <button class="audio-btn primary-audio" id="btn-quiz-play" type="button" style="font-size:1.05rem; padding:14px 22px;">
            🔊 Nghe phát âm
          </button>
          <button class="audio-btn slow-audio" id="btn-quiz-play-slow" type="button" style="padding:14px 18px;">
            🐢 Nghe chậm
          </button>
        </div>
        <span style="font-size:0.84rem; color:var(--ink-muted)">Nhấn nút để nghe lại bao nhiêu lần tùy thích</span>
      `;
      document.getElementById("btn-quiz-play").addEventListener("click", () => speakChinese(q.word.hanzi, 1.0));
      document.getElementById("btn-quiz-play-slow").addEventListener("click", () => speakChinese(q.word.hanzi, 0.7));
      // Tự động phát âm khi câu nghe hiện ra
      setTimeout(() => speakChinese(q.word.hanzi, 1.0), 180);
    } else if (q.type === "hanzi-to-meaning") {
      badge.textContent = "👀 Nhìn chữ Hán & chọn nghĩa tiếng Việt";
      prompt.innerHTML = `
        <div class="quiz-hanzi">${escapeHtml(q.word.hanzi)}</div>
        <button class="icon-mini-btn" id="btn-quiz-hint-audio" type="button">🔊 Nghe gợi ý</button>
      `;
      document.getElementById("btn-quiz-hint-audio").addEventListener("click", () => speakChinese(q.word.hanzi, 1.0));
    } else {
      badge.textContent = "🎨 Nhìn chữ Hán & chọn Pinyin đúng thanh điệu";
      prompt.innerHTML = `
        <div class="quiz-hanzi">${escapeHtml(q.word.hanzi)}</div>
        <span style="font-size:0.9rem; color:var(--ink-muted)">(${escapeHtml(q.word.meaning)})</span>
      `;
    }

    optionsEl.innerHTML = q.options
      .map((opt) => {
        const label = q.type === "hanzi-to-pinyin" ? renderColoredPinyin(opt.pinyin) : escapeHtml(opt.meaning);
        return `<button class="quiz-option-btn" data-opt-id="${opt.id}" type="button">${label}</button>`;
      })
      .join("");

    optionsEl.querySelectorAll(".quiz-option-btn").forEach((btn) => {
      btn.addEventListener("click", () => handleQuizAnswer(btn, q));
    });
  }

  function handleQuizAnswer(clickedBtn, q) {
    if (quizState.answered) return;
    quizState.answered = true;

    const chosenId = clickedBtn.dataset.optId;
    const isCorrect = chosenId === q.word.id;
    const allBtns = document.querySelectorAll("#quiz-options .quiz-option-btn");

    allBtns.forEach((b) => {
      b.disabled = true;
      if (b.dataset.optId === q.word.id) b.classList.add("correct");
    });

    const feedbackBar = document.getElementById("quiz-feedback-bar");
    const feedbackText = document.getElementById("quiz-feedback-text");
    feedbackBar.classList.remove("hidden", "is-correct", "is-wrong");

    if (isCorrect) {
      quizState.score++;
      document.getElementById("quiz-score").textContent = quizState.score;
      playSound("correct");
      feedbackBar.classList.add("is-correct");
      feedbackText.innerHTML = `✅ Chính xác! ${escapeHtml(q.word.hanzi)} (${renderColoredPinyin(q.word.pinyin)}) — ${escapeHtml(q.word.meaning)}`;
    } else {
      clickedBtn.classList.add("wrong");
      playSound("wrong");
      feedbackBar.classList.add("is-wrong");
      feedbackText.innerHTML = `❌ Chưa đúng rồi! Đáp án: ${escapeHtml(q.word.hanzi)} (${renderColoredPinyin(q.word.pinyin)}) — ${escapeHtml(q.word.meaning)}`;
    }

    document.getElementById("btn-quiz-next").textContent =
      quizState.currentIndex + 1 >= quizState.questions.length ? "Xem kết quả 🏆" : "Câu tiếp theo →";
  }

  function finishQuiz() {
    document.getElementById("quiz-container").classList.add("hidden");
    document.getElementById("quiz-summary").classList.remove("hidden");

    const total = quizState.questions.length;
    const xpEarned = quizState.score * 10 + (quizState.score === total ? 30 : 0);

    document.getElementById("quiz-final-score").textContent = `${quizState.score} / ${total}`;
    document.getElementById("quiz-final-xp").textContent = `+${xpEarned} XP`;

    const title = quizState.score >= 8 ? "Xuất sắc quá! 🎉" : quizState.score >= 5 ? "Làm tốt lắm! 👍" : "Cố lên nhé! 💪";
    document.getElementById("quiz-summary-title").textContent = title;
    document.getElementById("quiz-summary-desc").textContent =
      quizState.score === total
        ? "Bạn trả lời đúng tuyệt đối 100% và nhận thêm +30 XP thưởng!"
        : "Mỗi lần luyện tập giúp bạn nhớ mặt chữ và thanh điệu sâu hơn.";

    if (xpEarned > 0) addXP(xpEarned, "Hoàn thành bài trắc nghiệm!");
    if (quizState.score >= Math.ceil(total * 0.6)) {
      launchConfetti();
      playSound("complete");
    }
  }

  // ==================== 10. GAME GHÉP THẺ (MATCHING GAME) ====================
  const matchState = {
    topicId: 0,
    cards: [],
    selected: [],
    matchedCount: 0,
    totalPairs: 6,
    moves: 0,
    seconds: 0,
    timerId: null,
    locked: false
  };

  function formatTime(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, "0");
    const s = String(sec % 60).padStart(2, "0");
    return `${m}:${s}`;
  }

  function stopMatchTimer() {
    if (matchState.timerId) {
      clearInterval(matchState.timerId);
      matchState.timerId = null;
    }
  }

  function startMatchingGame() {
    stopMatchTimer();
    const pool = matchState.topicId === 0 ? VOCAB : VOCAB.filter((w) => w.topicId === matchState.topicId);
    const chosen = shuffleArray(pool).slice(0, Math.min(6, pool.length));

    matchState.totalPairs = chosen.length;
    matchState.matchedCount = 0;
    matchState.moves = 0;
    matchState.seconds = 0;
    matchState.selected = [];
    matchState.locked = false;

    const deck = [];
    chosen.forEach((w) => {
      deck.push({ uid: `${w.id}_zh`, pairId: w.id, type: "hanzi", text: w.hanzi, word: w, matched: false });
      deck.push({ uid: `${w.id}_vi`, pairId: w.id, type: "meaning", text: w.meaning, word: w, matched: false });
    });
    matchState.cards = shuffleArray(deck);

    document.getElementById("match-timer").textContent = "00:00";
    document.getElementById("match-pairs").textContent = `0 / ${matchState.totalPairs}`;
    document.getElementById("match-board").classList.remove("hidden");
    document.getElementById("match-summary").classList.add("hidden");

    renderMatchBoard();

    matchState.timerId = setInterval(() => {
      matchState.seconds++;
      document.getElementById("match-timer").textContent = formatTime(matchState.seconds);
    }, 1000);
  }

  function renderMatchBoard() {
    const board = document.getElementById("match-board");
    board.innerHTML = matchState.cards
      .map(
        (card, idx) => `
        <button
          class="match-card type-${card.type} ${card.matched ? "matched" : ""}"
          data-m-idx="${idx}"
          type="button"
          ${card.matched ? "disabled" : ""}
        >
          <span class="match-text">${escapeHtml(card.text)}</span>
          <span class="match-sub">${card.type === "hanzi" ? "Chữ Hán" : "Nghĩa Việt"}</span>
        </button>
      `
      )
      .join("");

    board.querySelectorAll(".match-card").forEach((btn) => {
      btn.addEventListener("click", () => handleMatchCardClick(Number(btn.dataset.mIdx), btn));
    });
  }

  function handleMatchCardClick(idx, btnEl) {
    if (matchState.locked) return;
    const card = matchState.cards[idx];
    if (!card || card.matched) return;
    if (matchState.selected.some((s) => s.idx === idx)) return;

    if (card.type === "hanzi") {
      speakChinese(card.word.hanzi, 1.0);
    }

    btnEl.classList.add("selected");
    matchState.selected.push({ idx, card, el: btnEl });

    if (matchState.selected.length < 2) return;

    matchState.moves++;
    matchState.locked = true;
    const [first, second] = matchState.selected;

    if (first.card.pairId === second.card.pairId && first.card.type !== second.card.type) {
      // Ghép đúng!
      playSound("correct");
      first.card.matched = true;
      second.card.matched = true;
      matchState.matchedCount++;
      document.getElementById("match-pairs").textContent = `${matchState.matchedCount} / ${matchState.totalPairs}`;

      setTimeout(() => {
        first.el.classList.remove("selected");
        second.el.classList.remove("selected");
        first.el.classList.add("matched");
        second.el.classList.add("matched");
        first.el.disabled = true;
        second.el.disabled = true;
        matchState.selected = [];
        matchState.locked = false;

        if (matchState.matchedCount === matchState.totalPairs) {
          finishMatchingGame();
        }
      }, 240);
    } else {
      // Ghép sai
      playSound("wrong");
      first.el.classList.add("wrong-shake");
      second.el.classList.add("wrong-shake");

      setTimeout(() => {
        first.el.classList.remove("selected", "wrong-shake");
        second.el.classList.remove("selected", "wrong-shake");
        matchState.selected = [];
        matchState.locked = false;
      }, 520);
    }
  }

  function finishMatchingGame() {
    stopMatchTimer();
    const speedBonus = matchState.seconds <= 25 ? 30 : matchState.seconds <= 45 ? 15 : 5;
    const xpEarned = 40 + speedBonus;

    document.getElementById("match-board").classList.add("hidden");
    document.getElementById("match-summary").classList.remove("hidden");
    document.getElementById("match-final-time").textContent = formatTime(matchState.seconds);
    document.getElementById("match-final-moves").textContent = matchState.moves;
    document.getElementById("match-final-xp").textContent = `+${xpEarned} XP`;

    addXP(xpEarned, "Hoàn thành game ghép thẻ!");
    launchConfetti();
    playSound("complete");
  }

  // ==================== 11. MODAL HUY HIỆU ====================
  function openBadgesModal() {
    const grid = document.getElementById("badges-grid");
    grid.innerHTML = TOPICS.map((t) => {
      const words = VOCAB.filter((w) => w.topicId === t.id);
      const done = words.filter((w) => state.learnedIds.includes(w.id)).length;
      const unlocked = state.earnedBadges.includes(t.id) || (words.length > 0 && done === words.length);
      return `
        <div class="badge-item ${unlocked ? "unlocked" : "locked"}">
          <div class="badge-icon-lg">${t.badgeIcon}</div>
          <div class="badge-info">
            <strong>${escapeHtml(t.badgeName)}</strong>
            <span>${escapeHtml(t.title)} (${done}/${words.length})</span>
          </div>
        </div>
      `;
    }).join("");
    document.getElementById("badges-modal").classList.remove("hidden");
  }

  function closeBadgesModal() {
    document.getElementById("badges-modal").classList.add("hidden");
  }

  // ==================== 12. GẮN SỰ KIỆN & KHỞI TẠO ====================
  function bindEvents() {
    // Chuyển tab điều hướng
    document.querySelectorAll(".nav-tab, .mobile-nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });
    document.getElementById("btn-brand-home").addEventListener("click", () => switchView("dashboard"));

    // Nút Hero Dashboard
    document.getElementById("btn-quick-learn").addEventListener("click", () => {
      openFlashcardTopic(state.lastTopicId || 1);
    });
    document.getElementById("btn-quick-quiz").addEventListener("click", () => {
      quizState.topicId = 0;
      document.getElementById("quiz-topic-select").value = "0";
      startQuiz();
      switchView("quiz");
    });

    // Nút nghe mẫu 5 thanh điệu
    document.querySelectorAll(".tone-demo-btn").forEach((btn) => {
      btn.addEventListener("click", () => speakChinese(btn.dataset.speak, 0.85));
    });

    // Tìm kiếm & lọc trên Dashboard
    const searchInput = document.getElementById("search-input");
    searchInput.addEventListener("input", (e) => {
      dashboardSearch = e.target.value;
      renderSearchAndFilterResults();
    });
    document.getElementById("btn-search-clear").addEventListener("click", () => {
      dashboardSearch = "";
      searchInput.value = "";
      renderSearchAndFilterResults();
    });
    document.getElementById("btn-close-search-results").addEventListener("click", () => {
      dashboardSearch = "";
      dashboardFilter = "all";
      searchInput.value = "";
      document.querySelectorAll(".filter-pill").forEach((p) => p.classList.toggle("active", p.dataset.filter === "all"));
      renderSearchAndFilterResults();
    });
    document.querySelectorAll(".filter-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        dashboardFilter = pill.dataset.filter;
        document.querySelectorAll(".filter-pill").forEach((p) => p.classList.toggle("active", p === pill));
        renderSearchAndFilterResults();
      });
    });

    // Âm thanh hiệu ứng & Huy hiệu
    document.getElementById("btn-sound-toggle").addEventListener("click", () => {
      state.soundEnabled = !state.soundEnabled;
      saveState();
      renderNavStats();
      showToast(state.soundEnabled ? "🔊 Đã bật âm thanh hiệu ứng" : "🔇 Đã tắt âm thanh hiệu ứng");
    });
    document.getElementById("btn-badges").addEventListener("click", openBadgesModal);
    document.getElementById("btn-close-badges").addEventListener("click", closeBadgesModal);
    document.getElementById("btn-close-badges-bottom").addEventListener("click", closeBadgesModal);
    document.getElementById("badges-modal").addEventListener("click", (e) => {
      if (e.target.id === "badges-modal") closeBadgesModal();
    });
    document.getElementById("btn-reset-progress").addEventListener("click", () => {
      if (confirm("Bạn có chắc muốn xóa toàn bộ tiến độ học, XP và huy hiệu không?")) {
        state = { ...defaultState, lastActiveDate: getTodayStr() };
        saveState();
        closeBadgesModal();
        renderNavStats();
        renderDashboard();
        buildFlashcardDeck();
        renderFlashcard();
        showToast("Đã đặt lại toàn bộ tiến độ học.");
      }
    });

    // Flashcard events
    document.getElementById("fc-topic-select").addEventListener("change", (e) => {
      fcTopicId = Number(e.target.value);
      if (fcTopicId > 0) {
        state.lastTopicId = fcTopicId;
        saveState();
      }
      buildFlashcardDeck();
      renderFlashcard();
    });
    document.getElementById("fc-filter-select").addEventListener("change", (e) => {
      fcFilter = e.target.value;
      buildFlashcardDeck();
      renderFlashcard();
    });
    document.getElementById("btn-fc-shuffle").addEventListener("click", () => {
      fcDeck = shuffleArray(fcDeck);
      fcIndex = 0;
      renderFlashcard();
      showToast("🔀 Đã xáo trộn thứ tự thẻ!");
    });
    document.getElementById("btn-fc-reset-filter").addEventListener("click", () => {
      fcFilter = "all";
      document.getElementById("fc-filter-select").value = "all";
      buildFlashcardDeck();
      renderFlashcard();
    });

    const flashcardEl = document.getElementById("flashcard");
    flashcardEl.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      flipFlashcard();
    });

    document.getElementById("btn-fc-speak-normal").addEventListener("click", (e) => {
      e.stopPropagation();
      if (fcDeck[fcIndex]) speakChinese(fcDeck[fcIndex].hanzi, 1.0);
    });
    document.getElementById("btn-fc-speak-slow").addEventListener("click", (e) => {
      e.stopPropagation();
      if (fcDeck[fcIndex]) speakChinese(fcDeck[fcIndex].hanzi, 0.7);
    });
    document.getElementById("btn-fc-speak-example").addEventListener("click", (e) => {
      e.stopPropagation();
      if (fcDeck[fcIndex]) speakChinese(fcDeck[fcIndex].example.hanzi, 0.92);
    });
    document.getElementById("btn-fc-open-write").addEventListener("click", (e) => {
      e.stopPropagation();
      if (fcDeck[fcIndex]) openWritingWord(fcDeck[fcIndex]);
    });

    document.getElementById("btn-fc-prev").addEventListener("click", () => stepFlashcard(-1));
    document.getElementById("btn-fc-next").addEventListener("click", () => stepFlashcard(1));
    document.getElementById("btn-fc-learned").addEventListener("click", () => {
      const word = fcDeck[fcIndex];
      if (!word) return;
      setWordStatus(word.id, "learned");
      if (fcFilter === "unlearned" || fcFilter === "review") {
        buildFlashcardDeck();
        renderFlashcard();
      } else {
        stepFlashcard(1);
      }
    });
    document.getElementById("btn-fc-review").addEventListener("click", () => {
      const word = fcDeck[fcIndex];
      if (!word) return;
      setWordStatus(word.id, "review");
      showToast("🔄 Đã đánh dấu cần ôn lại");
      stepFlashcard(1);
    });

    // Phím tắt cho Flashcard
    document.addEventListener("keydown", (e) => {
      if (currentView !== "flashcard") return;
      if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName)) return;

      if (e.code === "Space") {
        e.preventDefault();
        flipFlashcard();
      } else if (e.code === "ArrowRight") {
        stepFlashcard(1);
      } else if (e.code === "ArrowLeft") {
        stepFlashcard(-1);
      } else if (e.code === "KeyA" && fcDeck[fcIndex]) {
        speakChinese(fcDeck[fcIndex].hanzi, 1.0);
      }
    });

    // Tập viết (Hanzi Writer) events
    document.getElementById("write-topic-select").addEventListener("change", (e) => {
      writeTopicId = Number(e.target.value);
      const words = VOCAB.filter((w) => w.topicId === writeTopicId);
      writeCurrentWord = words[0] || VOCAB[0];
      renderWritingStrip();
      selectWritingWord(writeCurrentWord);
    });
    document.getElementById("btn-write-speak").addEventListener("click", () => speakChinese(writeCurrentWord.hanzi, 1.0));
    document.getElementById("btn-write-speak-slow").addEventListener("click", () => speakChinese(writeCurrentWord.hanzi, 0.7));
    document.getElementById("btn-write-animate").addEventListener("click", () => {
      if (writerInstance) {
        writerInstance.showCharacter();
        writerInstance.animateCharacter();
      }
    });
    document.getElementById("btn-write-quiz").addEventListener("click", startWritingQuiz);
    document.getElementById("btn-write-outline").addEventListener("click", () => {
      if (!writerInstance) return;
      outlineVisible = !outlineVisible;
      if (outlineVisible) {
        writerInstance.showOutline();
        document.getElementById("btn-write-outline").textContent = "👁️ Ẩn nét mờ";
      } else {
        writerInstance.hideOutline();
        document.getElementById("btn-write-outline").textContent = "👁️ Hiện nét mờ";
      }
    });
    document.getElementById("btn-write-reset").addEventListener("click", () => loadHanziWriterChar(writeCurrentChar));

    // Quiz events
    document.getElementById("quiz-topic-select").addEventListener("change", (e) => {
      quizState.topicId = Number(e.target.value);
      startQuiz();
    });
    document.getElementById("btn-quiz-restart").addEventListener("click", startQuiz);
    document.getElementById("btn-quiz-play-again").addEventListener("click", startQuiz);
    document.getElementById("btn-quiz-home").addEventListener("click", () => switchView("dashboard"));
    document.getElementById("btn-quiz-next").addEventListener("click", () => {
      if (quizState.currentIndex + 1 >= quizState.questions.length) {
        finishQuiz();
      } else {
        quizState.currentIndex++;
        renderQuizQuestion();
      }
    });

    // Matching Game events
    document.getElementById("match-topic-select").addEventListener("change", (e) => {
      matchState.topicId = Number(e.target.value);
      startMatchingGame();
    });
    document.getElementById("btn-match-restart").addEventListener("click", startMatchingGame);
    document.getElementById("btn-match-play-again").addEventListener("click", startMatchingGame);
    document.getElementById("btn-match-home").addEventListener("click", () => switchView("dashboard"));
  }

  // Khởi chạy ứng dụng
  function init() {
    populateTopicSelects();
    buildFlashcardDeck();
    renderNavStats();
    renderDashboard();
    bindEvents();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
