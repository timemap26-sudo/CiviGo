(() => {
  "use strict";

  const QS = window.CIVICS_QUESTIONS;
  const SECTIONS = window.CIVICS_SECTIONS;
  const byId = new Map(QS.map((q) => [q.id, q]));
  const $ = (id) => document.getElementById(id);

  // Questions that need more than one answer.
  const NEED = { 10: 2, 48: 2, 65: 3, 67: 2, 69: 2, 81: 5, 126: 3 };
  const NEED_ZH = { 2: "兩", 3: "三", 5: "五" };
  const TEST_SIZE = 20, PASS = 12, FAIL = TEST_SIZE - PASS + 1; // 9 wrong = cannot pass

  // ---------- storage ----------
  const store = {
    get(key, fallback) {
      try { const v = localStorage.getItem("civigo." + key); return v == null ? fallback : JSON.parse(v); }
      catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem("civigo." + key, JSON.stringify(value)); } catch { /* private mode */ }
    },
  };

  const settings = Object.assign(
    { voiceURI: "", rate: 0.9, autoRead: true, autoAns: true, showZh: true, readZh: false, pause: 4 },
    store.get("settings", {})
  );
  let progress = store.get("progress", {}); // id -> { c, w, last: "c" | "w" }
  let stars = new Set(store.get("stars", []));
  let localAns = store.get("local", {});
  let selected = new Set(store.get("sections", SECTIONS.map((s) => s.id)));
  let shuffle = store.get("shuffle", false);

  const saveProgress = () => store.set("progress", progress);
  const saveSettings = () => store.set("settings", settings);

  // ---------- speech synthesis ----------
  const synth = "speechSynthesis" in window ? window.speechSynthesis : null;
  let voices = [];

  function loadVoices() {
    if (!synth) return;
    voices = synth.getVoices();
    const sel = $("voiceSel");
    const en = voices.filter((v) => /^en[-_]/i.test(v.lang));
    en.sort((a, b) => score(b) - score(a));
    sel.innerHTML = "";
    const auto = new Option("自動（美式英文）", "");
    sel.add(auto);
    en.forEach((v) => sel.add(new Option(`${v.name} (${v.lang})`, v.voiceURI)));
    sel.value = en.some((v) => v.voiceURI === settings.voiceURI) ? settings.voiceURI : "";
  }
  function score(v) {
    let s = 0;
    if (/en[-_]US/i.test(v.lang)) s += 10;
    if (/natural|neural|premium|enhanced|google/i.test(v.name)) s += 5;
    if (v.localService) s += 1;
    return s;
  }
  function pickVoice(lang) {
    if (lang.startsWith("en")) {
      if (settings.voiceURI) {
        const v = voices.find((x) => x.voiceURI === settings.voiceURI);
        if (v) return v;
      }
      return voices.filter((v) => /^en[-_]/i.test(v.lang)).sort((a, b) => score(b) - score(a))[0] || null;
    }
    return voices.find((v) => /zh[-_](TW|Hant)/i.test(v.lang)) ||
      voices.find((v) => /zh[-_]HK/i.test(v.lang)) ||
      voices.find((v) => /^zh/i.test(v.lang)) || null;
  }

  function speak(text, { lang = "en-US", slow = false } = {}) {
    return new Promise((resolve) => {
      if (!synth || !text) return resolve();
      const u = new SpeechSynthesisUtterance(text);
      const v = pickVoice(lang);
      if (v) { u.voice = v; u.lang = v.lang; } else u.lang = lang;
      u.rate = settings.rate * (slow ? 0.7 : 1) * (lang.startsWith("zh") ? 1.05 : 1);
      let done = false;
      const finish = () => { if (!done) { done = true; clearTimeout(t); resolve(); } };
      // Some browsers never fire onend; fall back to an estimate.
      const t = setTimeout(finish, 2500 + (text.length * 95) / u.rate);
      u.onend = finish;
      u.onerror = finish;
      synth.speak(u);
    });
  }
  function stopSpeech() { if (synth) synth.cancel(); }

  const cleanForSpeech = (s) => s.replace(/\[.*?\]/g, "").replace(/[()]/g, "").replace(/\s+/g, " ").trim();

  function answerSpeech(q) {
    if (q.local) {
      const mine = (localAns[q.id] || "").trim();
      return mine ? `Answer: ${mine}.` : "Answers will vary. Please enter your own answer.";
    }
    const list = q.a.filter((a) => !a.startsWith("[")).map(cleanForSpeech);
    const need = NEED[q.id] || 1;
    if (list.length <= 4) return "Answer: " + list.join(". Or, ") + ".";
    return "For example: " + list.slice(0, Math.max(need, 3)).join(". ") + ".";
  }

  async function readQuestion(q, slow = false) {
    stopSpeech();
    await speak(`Question ${q.id}. ${q.q}`, { slow });
    if (settings.readZh) await speak(q.zh, { lang: "zh-TW" });
  }
  async function readAnswer(q) {
    stopSpeech();
    await speak(answerSpeech(q));
    if (settings.readZh && !q.local) await speak(q.az.slice(0, Math.max(NEED[q.id] || 1, 2)).join("，"), { lang: "zh-TW" });
  }

  // ---------- speech recognition (optional) ----------
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const STOP = new Set("the a an of to and or is it in for by on at be are was were that this they their there what who day".split(" "));
  const tokens = (s) => s.toLowerCase().replace(/u\.s\./g, "us").replace(/[^a-z0-9\s-]/g, " ").replace(/-/g, " ")
    .split(/\s+/).filter((w) => w && !STOP.has(w)).map((w) => w.replace(/s$/, ""));

  function variants(ans) {
    const out = [ans.replace(/\(.*?\)/g, " "), ans.replace(/[()]/g, " ")];
    const inner = ans.match(/\((\d+)\)/);
    if (inner) out.push(inner[1]);
    return out.map(tokens).filter((t) => t.length);
  }
  function matchAnswer(q, heard) {
    const h = new Set(tokens(heard));
    const answers = q.local ? [localAns[q.id] || ""] : q.a.filter((a) => !a.startsWith("["));
    let hits = 0;
    for (const a of answers) {
      if (variants(a).some((v) => v.every((w) => h.has(w)))) hits++;
    }
    return { hits, need: NEED[q.id] || 1 };
  }

  // ---------- views ----------
  const views = ["home", "card", "listen", "result"];
  function show(view, title) {
    views.forEach((v) => ($("view-" + v).hidden = v !== view));
    $("backBtn").hidden = view === "home";
    $("title").innerHTML = title || 'CiviGo <span class="sub">公民考試</span>';
    window.scrollTo(0, 0);
  }
  function goHome() {
    stopListen();
    stopSpeech();
    stopMic();
    session = null;
    show("home");
    renderHome();
  }

  // ---------- home ----------
  function inSelected(id) {
    return SECTIONS.some((s) => selected.has(s.id) && id >= s.from && id <= s.to);
  }
  function pool() {
    let ids = QS.map((q) => q.id).filter(inSelected);
    if (shuffle) ids = shuffled(ids);
    return ids;
  }
  function shuffled(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  const reviewIds = () => QS.map((q) => q.id).filter((id) => progress[id]?.last === "w" || stars.has(id));

  function renderHome() {
    const mastered = QS.filter((q) => progress[q.id]?.last === "c").length;
    const wrong = QS.filter((q) => progress[q.id]?.last === "w").length;
    const seen = QS.filter((q) => progress[q.id]).length;
    const pct = Math.round((mastered / QS.length) * 100);
    $("ringBar").style.strokeDasharray = `${pct} 100`;
    $("ringBar").style.opacity = pct ? 1 : 0;
    $("ringText").textContent = pct + "%";
    $("stats").innerHTML =
      `<span><b>${mastered}</b> 已掌握</span><span><b>${wrong}</b> 待加強</span><span><b>${QS.length - seen}</b> 未練習</span>`;
    const rc = reviewIds().length;
    $("reviewCount").textContent = rc ? `${rc} 題（答錯 + 收藏）` : "目前沒有錯題，繼續保持！";

    $("sectionChips").innerHTML = "";
    const all = document.createElement("button");
    all.className = "chip" + (selected.size === SECTIONS.length ? " on" : "");
    all.textContent = "全部 128 題";
    all.onclick = () => { selected = new Set(SECTIONS.map((s) => s.id)); store.set("sections", [...selected]); renderHome(); };
    $("sectionChips").append(all);
    SECTIONS.forEach((s) => {
      const b = document.createElement("button");
      b.className = "chip" + (selected.has(s.id) && selected.size !== SECTIONS.length ? " on" : "");
      b.textContent = `${s.zh}（${s.from}–${s.to}）`;
      b.title = s.en;
      b.onclick = () => {
        if (selected.size === SECTIONS.length) selected = new Set([s.id]);
        else if (selected.has(s.id)) { selected.delete(s.id); if (!selected.size) selected = new Set(SECTIONS.map((x) => x.id)); }
        else selected.add(s.id);
        store.set("sections", [...selected]);
        renderHome();
      };
      $("sectionChips").append(b);
    });
    $("shuffleChk").checked = shuffle;
    renderList();
  }

  function renderList() {
    const term = $("search").value.trim().toLowerCase();
    const ol = $("qlist");
    ol.innerHTML = "";
    const frag = document.createDocumentFragment();
    QS.filter((q) => inSelected(q.id))
      .filter((q) => !term || q.q.toLowerCase().includes(term) || q.zh.includes(term) || String(q.id) === term ||
        q.a.some((a) => a.toLowerCase().includes(term)))
      .forEach((q) => {
        const li = document.createElement("li");
        const st = progress[q.id]?.last || "";
        li.innerHTML = `<span class="n">${q.id}</span><span class="t"></span><span class="dot ${st}"></span>`;
        const t = li.querySelector(".t");
        t.textContent = q.q;
        if (settings.showZh) { const sm = document.createElement("small"); sm.textContent = q.zh; t.append(sm); }
        li.onclick = () => startSession("study", QS.filter((x) => inSelected(x.id)).map((x) => x.id), q.id);
        frag.append(li);
      });
    ol.append(frag);
    if (!ol.children.length) ol.innerHTML = '<li class="muted">找不到符合的題目</li>';
  }

  // ---------- card session (study / review / test) ----------
  let session = null;

  function startSession(mode, ids, startId) {
    if (!ids.length) { alert("這個範圍沒有題目。"); return; }
    session = { mode, ids, i: startId ? Math.max(0, ids.indexOf(startId)) : 0, correct: 0, wrong: 0, missed: [], graded: {} };
    if (history.state?.v !== "card") history.pushState({ v: "card" }, "");
    const titles = { study: "逐題練習", review: "錯題複習", test: "模擬面試" };
    show("card", titles[mode]);
    $("navRow").hidden = mode === "test";
    $("micBtn").hidden = !SR;
    renderCard(true);
  }

  function renderCard(autoplay) {
    stopMic();
    const s = session;
    const q = byId.get(s.ids[s.i]);
    s.revealed = false;

    $("qNum").textContent = s.mode === "test" ? `第 ${s.i + 1} 題` : `#${q.id}`;
    $("qEn").textContent = q.q;
    $("qZh").textContent = q.zh;
    $("qZh").hidden = !settings.showZh;
    $("liveBadge").hidden = !q.live;
    $("starBtn").textContent = stars.has(q.id) ? "★" : "☆";
    $("starBtn").classList.toggle("on", stars.has(q.id));
    $("heard").hidden = true;
    $("answerBox").hidden = true;
    $("actionsReveal").hidden = false;
    $("actionsGrade").hidden = true;

    if (s.mode === "test") {
      $("posText").textContent = `第 ${s.i + 1} / ${TEST_SIZE} 題`;
      $("scoreText").textContent = `✓ ${s.correct}　✗ ${s.wrong}`;
      $("pbar").style.width = (s.i / TEST_SIZE) * 100 + "%";
    } else {
      $("posText").textContent = `${s.i + 1} / ${s.ids.length}`;
      const p = progress[q.id];
      $("scoreText").textContent = p ? `答對 ${p.c} 次・答錯 ${p.w} 次` : "第一次練習";
      $("pbar").style.width = ((s.i + 1) / s.ids.length) * 100 + "%";
    }
    $("prevBtn").disabled = s.i === 0;

    // Answer box content
    const need = NEED[q.id];
    $("needText").hidden = !need;
    if (need) $("needText").textContent = `這題要說出 ${NEED_ZH[need]}個 答案（${need} answers）`;
    const ul = $("ansList");
    ul.innerHTML = "";
    q.a.forEach((a, i) => {
      const li = document.createElement("li");
      li.textContent = a;
      if (settings.showZh && q.az[i]) { const sm = document.createElement("small"); sm.textContent = q.az[i]; li.append(sm); }
      ul.append(li);
    });
    $("localBox").hidden = !q.local;
    $("localInput").value = localAns[q.id] || "";
    $("liveNote").hidden = !q.live;

    if (autoplay && settings.autoRead) readQuestion(q);
  }

  function reveal() {
    if (!session || session.revealed) return;
    session.revealed = true;
    const q = byId.get(session.ids[session.i]);
    $("answerBox").hidden = false;
    $("actionsReveal").hidden = true;
    $("actionsGrade").hidden = false;
    if (settings.autoAns) readAnswer(q);
  }

  function grade(ok) {
    const s = session;
    if (!s) return;
    const id = s.ids[s.i];
    const p = progress[id] || { c: 0, w: 0 };
    if (ok) p.c++; else p.w++;
    p.last = ok ? "c" : "w";
    progress[id] = p;
    saveProgress();

    if (s.mode === "test") {
      if (ok) s.correct++; else { s.wrong++; s.missed.push(id); }
      if (s.correct >= PASS || s.wrong >= FAIL || s.i + 1 >= TEST_SIZE) return finishTest();
    }
    next();
  }

  function next() {
    const s = session;
    if (s.i + 1 >= s.ids.length) {
      if (s.mode === "test") return finishTest();
      stopSpeech();
      alert(s.mode === "review" ? "這一輪複習完成！" : "這個範圍練習完了！");
      return goHome();
    }
    s.i++;
    renderCard(true);
  }
  function prev() {
    if (session && session.i > 0) { session.i--; renderCard(true); }
  }

  function finishTest() {
    const s = session;
    const pass = s.correct >= PASS;
    stopSpeech();
    show("result", "面試結果");
    $("resEmoji").textContent = pass ? "🎉" : "💪";
    $("resTitle").textContent = pass ? "恭喜通過！" : "這次沒過，再加油！";
    $("resText").textContent = `共問 ${s.correct + s.wrong} 題：答對 ${s.correct} 題、答錯 ${s.wrong} 題（答對 ${PASS} 題即通過，答錯 ${FAIL} 題即不通過）`;
    speak(pass ? "Congratulations! You passed the civics test." : "You did not pass this time. Keep practicing!");
    $("resMissedCard").hidden = !s.missed.length;
    const ol = $("resMissed");
    ol.innerHTML = "";
    s.missed.forEach((id) => {
      const q = byId.get(id);
      const li = document.createElement("li");
      li.innerHTML = `<span class="n">${id}</span><span class="t"></span>`;
      const t = li.querySelector(".t");
      t.textContent = q.q;
      const sm = document.createElement("small");
      sm.textContent = q.a.slice(0, 3).join(" / ");
      t.append(sm);
      li.onclick = () => readQuestion(q).then(() => readAnswer(q));
      ol.append(li);
    });
  }

  // mic answer
  let rec = null;
  function stopMic() {
    if (rec) { try { rec.abort(); } catch { /* ignore */ } rec = null; }
    $("micBtn").classList.remove("listening");
    $("micBtn").textContent = "🎙️ 用說的回答";
  }
  function startMic() {
    if (!SR || !session) return;
    if (rec) return stopMic();
    stopSpeech();
    const q = byId.get(session.ids[session.i]);
    rec = new SR();
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.maxAlternatives = 3;
    let finalText = "";
    $("micBtn").classList.add("listening");
    $("micBtn").textContent = "● 聆聽中…（再按停止）";
    const heard = $("heard");
    heard.hidden = false;
    heard.className = "heard";
    heard.textContent = "請用英文說出答案…";
    rec.onresult = (e) => {
      let text = "";
      for (const r of e.results) text += r[0].transcript + " ";
      heard.textContent = "聽到：" + text.trim();
      if (e.results[e.results.length - 1].isFinal) {
        finalText = [...e.results].map((r) => [...r].map((alt) => alt.transcript).join(" ")).join(" ");
      }
    };
    rec.onerror = (e) => {
      heard.textContent = e.error === "not-allowed" ? "無法使用麥克風，請在瀏覽器允許麥克風權限。" : "沒有聽清楚，請再試一次。";
    };
    rec.onend = () => {
      const shown = heard.textContent;
      stopMic();
      if (!finalText) return;
      const { hits, need } = matchAnswer(q, finalText);
      const ok = hits >= need;
      heard.className = "heard " + (ok ? "ok" : "no");
      heard.textContent = `${shown}\n${ok ? "✓ 看起來答對了！" : hits ? `△ 比對到 ${hits} 個答案，這題需要 ${need} 個` : "？沒有比對到答案，請對照下方答案自行判斷"}`;
      heard.style.whiteSpace = "pre-line";
      reveal();
    };
    rec.start();
  }

  // ---------- listen mode ----------
  let listen = null;
  let listenToken = 0;
  function startListen(ids) {
    if (!synth) { alert("這個瀏覽器不支援語音朗讀，請改用 Chrome、Safari 或 Edge。"); return; }
    if (!ids.length) { alert("這個範圍沒有題目。"); return; }
    listen = { ids, i: 0, playing: true };
    history.pushState({ v: "listen" }, "");
    show("listen", "聽力播放");
    runListen();
  }
  function renderListen() {
    const q = byId.get(listen.ids[listen.i]);
    $("lNum").textContent = `#${q.id}`;
    $("lQ").textContent = q.q;
    $("lZh").textContent = q.zh;
    $("lZh").hidden = !settings.showZh;
    $("lA").hidden = true;
    $("lA").innerHTML = "";
    const ul = document.createElement("ul");
    (q.local && localAns[q.id] ? [localAns[q.id]] : q.a).forEach((a, i) => {
      const li = document.createElement("li");
      li.textContent = a;
      if (settings.showZh && q.az[i] && !(q.local && localAns[q.id])) { const sm = document.createElement("small"); sm.textContent = q.az[i]; li.append(sm); }
      ul.append(li);
    });
    $("lA").append(ul);
    $("lpos").textContent = `${listen.i + 1} / ${listen.ids.length}`;
    $("lbar").style.width = ((listen.i + 1) / listen.ids.length) * 100 + "%";
    $("lPlay").textContent = listen.playing ? "⏸" : "▶";
  }
  async function runListen() {
    const token = ++listenToken;
    const alive = () => listen && listen.playing && token === listenToken;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    while (alive()) {
      renderListen();
      const q = byId.get(listen.ids[listen.i]);
      await readQuestion(q);
      if (!alive()) return;
      await sleep(settings.pause * 1000);
      if (!alive()) return;
      $("lA").hidden = false;
      await readAnswer(q);
      if (!alive()) return;
      await sleep(1500);
      if (!alive()) return;
      if (listen.i + 1 >= listen.ids.length) { listen.playing = false; renderListen(); speak("You have finished all questions."); return; }
      listen.i++;
    }
  }
  function stopListen() { listenToken++; if (listen) listen.playing = false; }
  function listenJump(d) {
    if (!listen) return;
    stopListen(); stopSpeech();
    listen.i = Math.min(listen.ids.length - 1, Math.max(0, listen.i + d));
    listen.playing = true;
    runListen();
  }

  // ---------- settings dialog ----------
  function openSettings() {
    loadVoices();
    $("rateRange").value = settings.rate;
    $("rateVal").textContent = settings.rate.toFixed(2) + "×";
    $("pauseRange").value = settings.pause;
    $("pauseVal").textContent = settings.pause;
    $("autoReadChk").checked = settings.autoRead;
    $("autoAnsChk").checked = settings.autoAns;
    $("showZhChk").checked = settings.showZh;
    $("readZhChk").checked = settings.readZh;
    $("voiceWarn").hidden = !!synth;
    $("settings").showModal();
  }

  // ---------- wire up ----------
  function bind() {
    document.querySelectorAll(".mode").forEach((b) => {
      b.onclick = () => {
        const m = b.dataset.mode;
        if (m === "study") startSession("study", pool());
        else if (m === "test") startSession("test", shuffled(QS.map((q) => q.id)).slice(0, TEST_SIZE));
        else if (m === "listen") startListen(pool());
        else if (m === "review") {
          const ids = reviewIds();
          if (!ids.length) { alert("目前沒有答錯或收藏的題目。先去「逐題練習」吧！"); return; }
          startSession("review", shuffle ? shuffled(ids) : ids);
        }
      };
    });
    $("shuffleChk").onchange = (e) => { shuffle = e.target.checked; store.set("shuffle", shuffle); };
    $("search").oninput = renderList;

    $("backBtn").onclick = () => history.back();
    window.addEventListener("popstate", goHome);
    $("settingsBtn").onclick = openSettings;

    $("speakBtn").onclick = () => readQuestion(byId.get(session.ids[session.i]));
    $("slowBtn").onclick = () => readQuestion(byId.get(session.ids[session.i]), true);
    $("speakAnsBtn").onclick = () => readAnswer(byId.get(session.ids[session.i]));
    $("micBtn").onclick = startMic;
    $("revealBtn").onclick = reveal;
    $("rightBtn").onclick = () => grade(true);
    $("wrongBtn").onclick = () => grade(false);
    $("nextBtn").onclick = next;
    $("prevBtn").onclick = prev;
    $("starBtn").onclick = () => {
      const id = session.ids[session.i];
      stars.has(id) ? stars.delete(id) : stars.add(id);
      store.set("stars", [...stars]);
      $("starBtn").textContent = stars.has(id) ? "★" : "☆";
      $("starBtn").classList.toggle("on", stars.has(id));
    };
    $("localInput").oninput = (e) => {
      const id = session.ids[session.i];
      localAns[id] = e.target.value;
      store.set("local", localAns);
    };

    $("lPlay").onclick = () => {
      if (!listen) return;
      if (listen.playing) { stopListen(); stopSpeech(); renderListen(); }
      else { listen.playing = true; runListen(); }
    };
    $("lPrev").onclick = () => listenJump(-1);
    $("lNext").onclick = () => listenJump(1);

    $("resHome").onclick = () => history.back();
    $("resAgain").onclick = () => {
      startSession("test", shuffled(QS.map((q) => q.id)).slice(0, TEST_SIZE));
    };

    $("voiceSel").onchange = (e) => { settings.voiceURI = e.target.value; saveSettings(); };
    $("rateRange").oninput = (e) => { settings.rate = +e.target.value; $("rateVal").textContent = settings.rate.toFixed(2) + "×"; saveSettings(); };
    $("pauseRange").oninput = (e) => { settings.pause = +e.target.value; $("pauseVal").textContent = settings.pause; saveSettings(); };
    [["autoReadChk", "autoRead"], ["autoAnsChk", "autoAns"], ["showZhChk", "showZh"], ["readZhChk", "readZh"]].forEach(([el, key]) => {
      $(el).onchange = (e) => {
        settings[key] = e.target.checked; saveSettings();
        if (session) renderCard(false); else renderHome();
      };
    });
    $("testVoiceBtn").onclick = () => { stopSpeech(); speak("What is the supreme law of the land? The Constitution."); };
    $("resetBtn").onclick = () => {
      if (!confirm("確定要清除所有練習紀錄和收藏嗎？")) return;
      progress = {}; stars = new Set();
      saveProgress(); store.set("stars", []);
      renderHome();
    };

    document.addEventListener("keydown", (e) => {
      if (e.target.matches("input, select, textarea") || $("settings").open || $("view-card").hidden || !session) return;
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); session.revealed ? null : reveal(); }
      else if (e.key === "ArrowRight" && session.mode !== "test") next();
      else if (e.key === "ArrowLeft" && session.mode !== "test") prev();
      else if (e.key === "1" && session.revealed) grade(false);
      else if (e.key === "2" && session.revealed) grade(true);
      else if (e.key.toLowerCase() === "r") readQuestion(byId.get(session.ids[session.i]));
    });

    if (synth) {
      loadVoices();
      synth.addEventListener?.("voiceschanged", loadVoices);
    }
  }

  bind();
  renderHome();

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
})();
