// SPDX-License-Identifier: AGPL-3.0-or-later
// Sona Knockout for Linux: GTK 3, run with GJS. Copyright (C) 2026 Carol and Josh (jhdrummer3).
// A boxing career with real-time fights by sound, a gym, a shop and AI announcers, for blind and
// sighted players. The rules, sounds and pictures are shared with Windows and Android (in ../www).
imports.gi.versions.Gtk = "3.0";
imports.gi.versions.Gdk = "3.0";
imports.gi.versions.Atk = "1.0";
imports.gi.versions.Soup = "3.0";
const { Gtk, Gdk, GLib, Gio, Atk, Soup } = imports.gi;
const Cairo = imports.cairo;
const System = imports.system;
let Gst = null;
try { imports.gi.versions.Gst = "1.0"; Gst = imports.gi.Gst; Gst.init(null); } catch (e) { Gst = null; }

const APP_ID = "org.sona.Knockout";
const HERE = GLib.path_get_dirname(System.programPath || System.programInvocationName);
const WWW = GLib.getenv("BP_WWW") || GLib.build_filenamev([HERE, "..", "www"]);
const SILENT = !!GLib.getenv("BP_SILENT");            // tests: no speech, no sound
const TEST_AUDIO = !!GLib.getenv("BP_TEST_AUDIO");    // tests: real announcer voices, but every sound goes to a silent output
function readText(path) { const [, bytes] = GLib.file_get_contents(path); return new TextDecoder().decode(bytes); }
const NS = (0, eval)(["boxing.js", "sounds.js", "draw.js"].map(f => readText(GLib.build_filenamev([WWW, f]))).join("\n;\n") + "\n;({ KO, SK, KOD })");
const { KO, SK, KOD } = NS;
const NAME = KO.NAME;

// ---- Files -------------------------------------------------------------------------------------------
const CONFIG_DIR = GLib.build_filenamev([GLib.get_user_config_dir(), "sona-knockout"]);
const SAVE = GLib.build_filenamev([CONFIG_DIR, "save.json"]);
const DATA_DIR = GLib.build_filenamev([GLib.get_user_data_dir(), "sona-knockout"]);
const VOICE_DIR = GLib.build_filenamev([DATA_DIR, "voices"]);
const CACHE_DIR = GLib.build_filenamev([GLib.get_user_cache_dir(), "sona-knockout"]);
const SOUND_DIR = GLib.build_filenamev([CACHE_DIR, "sounds-" + KO.VERSION]);
const CALLS_DIR = GLib.build_filenamev([CACHE_DIR, "calls"]);
function loadSave() { try { return JSON.parse(readText(SAVE)); } catch (e) { return null; } }
function writeSave(v) { try { GLib.mkdir_with_parents(CONFIG_DIR, 0o700); GLib.file_set_contents(SAVE + ".new", JSON.stringify(v)); GLib.rename(SAVE + ".new", SAVE); } catch (e) { /* not saved */ } }
function screenReaderRunning() { try { const [, out] = GLib.spawn_command_line_sync("pgrep -f -i -c /linda-|orca"); return parseInt(new TextDecoder().decode(out), 10) > 0; } catch (e) { return false; } }

const ROLES = [
  { id: "pbp", name: "Blow-by-blow announcer", voice: "en_US-ryan-high", rate: 1.1 },
  { id: "color", name: "Color commentator", voice: "en_US-joe-medium", rate: 1 },
  { id: "ring", name: "Ring announcer", voice: "en_US-hfc_male-medium", rate: 0.9 },
  { id: "ref", name: "Referee", voice: "en_US-joe-medium", rate: 1.2 },
  { id: "trainer", name: "Your trainer", voice: "en_US-kristin-medium", rate: 1.05 }
];
const PIPER_VOICES = [["en_US-ryan-high", "Ryan, United States"], ["en_US-joe-medium", "Joe, United States"], ["en_US-hfc_male-medium", "Hal, United States"], ["en_US-kristin-medium", "Kristin, United States"],
  ["en_US-lessac-medium", "Lessac, United States"], ["en_US-amy-medium", "Amy, United States"], ["en_US-hfc_female-medium", "Faith, United States"], ["en_GB-alan-medium", "Alan, England"],
  ["en_GB-northern_english_male-medium", "Northern English man"], ["en_GB-cori-high", "Cori, England"]];
const DEFAULTS = { level: "Rookie", roundLen: 120, speech: true, speakMenus: null, announcers: true, piper: true, voices: {}, callRate: 1, rate: 1,
  sounds: true, volume: 85, crowd: true, crowdVolume: 40, music: true, pictures: true, large: false, contrast: false };
function fill(s) {
  s = s && typeof s === "object" ? s : {};
  for (const k in DEFAULTS) if (!(k in s) || (typeof s[k] !== typeof DEFAULTS[k] && DEFAULTS[k] !== null)) s[k] = JSON.parse(JSON.stringify(DEFAULTS[k]));
  for (const r of ROLES) if (!s.voices[r.id]) s.voices[r.id] = r.voice;
  if (s.speakMenus === null) s.speakMenus = !screenReaderRunning();
  return s;
}

// ---- The app voice (help and menus) -----------------------------------------------------------------------
class Speaker {
  constructor() {
    this.pipe = null; this.proc = null; this.waiting = {}; this.next = 1;
    if (SILENT || TEST_AUDIO) return;
    try {
      this.proc = Gio.Subprocess.new(["python3", GLib.build_filenamev([HERE, "speak_helper.py"])], Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE);
      this.pipe = this.proc.get_stdin_pipe(); this.out = new Gio.DataInputStream({ base_stream: this.proc.get_stdout_pipe() }); this.listen();
    } catch (e) { this.proc = null; }
  }
  listen() {
    this.out.read_line_async(GLib.PRIORITY_DEFAULT, null, (s, r) => {
      let line = null; try { [line] = s.read_line_finish_utf8(r); } catch (e) { line = null; }
      if (line === null) { for (const k in this.waiting) this.waiting[k](); this.waiting = {}; return; }
      const m = /^DONE (\d+)$/.exec(line); if (m && this.waiting[m[1]]) { const f = this.waiting[m[1]]; delete this.waiting[m[1]]; f(); }
      this.listen();
    });
  }
  send(line) { if (!this.pipe) return; try { this.pipe.write_all(new TextEncoder().encode(line + "\n"), null); } catch (e) { this.pipe = null; } }
  say(text, urgent, rate) { this.send("SAY " + Math.round(175 * (rate || 1)) + " " + (urgent ? 1 : 0) + " " + String(text).replace(/\s+/g, " ")); }
  read(text, rate) {
    return new Promise(res => {
      if (!this.pipe) { GLib.timeout_add(GLib.PRIORITY_DEFAULT, SILENT ? 10 : 400, () => { res(); return false; }); return; }
      const id = String(this.next++); this.waiting[id] = res;
      this.send("READ " + id + " " + Math.round(175 * (rate || 1)) + " " + String(text).replace(/\s+/g, " "));
    });
  }
  stop() { this.send("STOP"); }
  close() { this.stop(); if (this.proc) this.proc.force_exit(); }
}

// ---- Sounds: uncompressed WAV files, played with GStreamer ----------------------------------------------------
class Sounds {
  constructor(win) {
    this.win = win; this.playing = new Set(); this.crowdBin = null; this.crowdLevel = 0; this.n = 0;
    this.ok = Gst !== null && Gst.ElementFactory.find("playbin") !== null && !SILENT;
    if (this.ok) { try { this.maker = Gio.Subprocess.new(["gjs", GLib.build_filenamev([HERE, "makesounds.js"]), SOUND_DIR, WWW], Gio.SubprocessFlags.NONE); } catch (e) { this.maker = null; } }
  }
  path(name) { return GLib.build_filenamev([SOUND_DIR, name + ".wav"]); }
  has(name) { return GLib.file_test(this.path(name), GLib.FileTest.EXISTS); }
  bin(path, vol) {
    const pb = Gst.ElementFactory.make("playbin", null); if (!pb) return null;
    pb.set_property("uri", GLib.filename_to_uri(path, null)); pb.set_property("volume", Math.max(0, Math.min(1.5, vol)));
    if (TEST_AUDIO) { const sink = Gst.ElementFactory.make("fakesink", null); sink.set_property("sync", true); pb.set_property("audio-sink", sink); }
    return pb;
  }
  // pan: -1 left to 1 right, so you hear which side a punch comes from.
  start(path, vol, done, pan) {
    const pb = this.bin(path, vol); if (!pb) { if (done) done(); return null; }
    if (pan) { const pano = Gst.ElementFactory.make("audiopanorama", null); if (pano) { pano.set_property("panorama", Math.max(-1, Math.min(1, pan))); pb.set_property("audio-filter", pano); } }
    const bus = pb.get_bus(); bus.add_signal_watch();
    bus.connect("message", (_b, msg) => { if (msg.type === Gst.MessageType.EOS || msg.type === Gst.MessageType.ERROR) { pb.set_state(Gst.State.NULL); bus.remove_signal_watch(); this.playing.delete(pb); if (done) done(); } });
    this.playing.add(pb); pb.set_state(Gst.State.PLAYING);
    return pb;
  }
  play(name, vol, pan) {
    const S = this.win.S; if (!this.ok || !S.sounds || this.playing.size > 14 || !this.has(name)) return;
    this.start(this.path(name), (vol === undefined ? 1 : vol) * S.volume / 100, null, pan);
  }
  music(name) { if (this.win.S.music) this.play(name, 0.9); }
  // The heavy bag's rising tone.
  tone(pos) {
    if (!this.ok || !this.win.S.sounds) return;
    const band = Math.round(pos * 8), path = GLib.build_filenamev([CACHE_DIR, "tone-" + band + ".wav"]);
    if (!GLib.file_test(path, GLib.FileTest.EXISTS)) { GLib.mkdir_with_parents(CACHE_DIR, 0o700); GLib.file_set_contents(path, SK.wavBytes(SK.windTone(band / 8))); }
    this.start(path, this.win.S.volume / 100);
  }
  crowd(level) {
    this.crowdLevel = level; if (!this.ok) return;
    const vol = this.win.S.crowd && level > 0 ? level * this.win.S.crowdVolume / 40 : 0;
    if (!this.crowdBin) {
      if (vol <= 0) return;
      if (!this.has("crowd")) { GLib.timeout_add(GLib.PRIORITY_DEFAULT, 800, () => { this.crowd(this.crowdLevel); return false; }); return; }
      const pb = this.bin(this.path("crowd"), vol); if (!pb) return;
      const bus = pb.get_bus(); bus.add_signal_watch();
      bus.connect("message", (_b, msg) => { if (msg.type === Gst.MessageType.EOS) pb.seek_simple(Gst.Format.TIME, Gst.SeekFlags.FLUSH, 0); });
      this.crowdBin = pb; this.crowdBus = bus; pb.set_state(Gst.State.PLAYING);
    }
    this.crowdBin.set_property("volume", vol);
  }
  stopCrowd() { if (this.crowdBin) { this.crowdBin.set_state(Gst.State.NULL); this.crowdBus.remove_signal_watch(); this.crowdBin = null; } }
  stopAll() { for (const pb of this.playing) pb.set_state(Gst.State.NULL); this.playing.clear(); this.stopCrowd(); if (this.maker) this.maker.force_exit(); }
}

// ---- The announcers: Piper AI voices, one for each job in the booth ---------------------------------------------------------
const session = new Soup.Session({ timeout: 60, user_agent: "SonaKnockout/" + KO.VERSION });
function download(url, path) {
  return new Promise((resolve, reject) => {
    const msg = Soup.Message.new("GET", url); if (!msg) { reject(new Error("bad address")); return; }
    session.send_async(msg, GLib.PRIORITY_DEFAULT, null, (s, r) => {
      let input; try { input = s.send_finish(r); } catch (e) { reject(e); return; }
      if (msg.get_status() !== 200) { reject(new Error("HTTP " + msg.get_status())); return; }
      const file = Gio.File.new_for_path(path + ".part"); let out;
      try { out = file.replace(null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null); } catch (e) { reject(e); return; }
      const step = () => input.read_bytes_async(262144, GLib.PRIORITY_DEFAULT, null, (i, rr) => {
        let b; try { b = i.read_bytes_finish(rr); } catch (e) { reject(e); return; }
        if (b.get_size() === 0) { try { out.close(null); input.close(null); file.move(Gio.File.new_for_path(path), Gio.FileCopyFlags.OVERWRITE, null, null); resolve(path); } catch (e) { reject(e); } return; }
        try { out.write_bytes(b, null); } catch (e) { reject(e); return; }
        step();
      });
      step();
    });
  });
}
function isPiper(path) { try { const [ok, out, err] = GLib.spawn_sync(null, [path, "--help"], null, GLib.SpawnFlags.SEARCH_PATH, null); const t = new TextDecoder().decode(out) + new TextDecoder().decode(err); return ok && /--model/.test(t) && /output[-_]file/.test(t); } catch (e) { return false; } }
function findPiper() {
  const env = GLib.getenv("BP_PIPER"); if (env && GLib.file_test(env, GLib.FileTest.IS_EXECUTABLE)) return env;
  for (const own of [GLib.build_filenamev([DATA_DIR, "piper", "piper"]), GLib.build_filenamev([GLib.get_user_data_dir(), "sona-ballpark", "piper", "piper"])]) if (GLib.file_test(own, GLib.FileTest.IS_EXECUTABLE) && isPiper(own)) return own;
  const onPath = GLib.find_program_in_path("piper"); if (onPath && isPiper(onPath)) return onPath;
  return null;
}
function voiceUrl(id) { const m = /^([a-z]{2})_([A-Z]{2})-(.+)-(x_low|low|medium|high)$/.exec(id || ""); return m ? "https://huggingface.co/rhasspy/piper-voices/resolve/main/" + m[1] + "/" + m[1] + "_" + m[2] + "/" + m[3] + "/" + m[4] + "/" + id + ".onnx" : null; }
class Booth {
  constructor(win) { this.win = win; this.piper = SILENT ? null : findPiper(); this.queue = []; this.playing = false; this.token = 0; this.cur = null; this.getting = {}; this.made = new Map(); this.spoken = 0; }
  role(id) { return ROLES.find(r => r.id === id) || ROLES[0]; }
  usePiper() { return !!this.piper && this.win.S.piper && !SILENT; }
  model(voice) {
    const m = GLib.build_filenamev([VOICE_DIR, voice + ".onnx"]);
    if (GLib.file_test(m, GLib.FileTest.EXISTS) && GLib.file_test(m + ".json", GLib.FileTest.EXISTS)) return Promise.resolve(m);
    if (this.getting[voice]) return this.getting[voice];
    const url = voiceUrl(voice); if (!url) return Promise.reject(new Error("bad voice"));
    GLib.mkdir_with_parents(VOICE_DIR, 0o755);
    this.win.status("Downloading an announcer's voice, about 60 megabytes. This happens only once.");
    this.getting[voice] = download(url + ".json", m + ".json").then(() => download(url, m)).then(() => { delete this.getting[voice]; return m; }, e => { delete this.getting[voice]; throw e; });
    return this.getting[voice];
  }
  // Each line is kept as a WAV file, so calls like "Strike!" are said at once the next time.
  synth(text, who) {
    const voice = this.win.S.voices[who] || this.role(who).voice, rate = this.win.S.callRate * this.role(who).rate;
    const key = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA1, voice + "|" + rate + "|" + text, -1);
    const out = GLib.build_filenamev([CALLS_DIR, key + ".wav"]);
    if (GLib.file_test(out, GLib.FileTest.EXISTS)) return Promise.resolve(out);
    if (this.made.has(key)) return this.made.get(key);
    const p = this.model(voice).then(model => new Promise((res, rej) => {
      GLib.mkdir_with_parents(CALLS_DIR, 0o700);
      try {
        const proc = Gio.Subprocess.new([this.piper, "--model", model, "--output_file", out + ".part.wav", "--length_scale", String(Math.round(1000 / rate) / 1000), "--sentence_silence", "0.15"],
          Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
        proc.communicate_utf8_async(String(text).replace(/\s+/g, " ") + "\n", null, (pr, r) => {
          try { pr.communicate_utf8_finish(r); } catch (e) { rej(e); return; }
          if (!pr.get_successful()) { rej(new Error("piper failed")); return; }
          GLib.rename(out + ".part.wav", out);
          const keep = GLib.getenv("BP_KEEP_WAV"); if (keep) { try { Gio.File.new_for_path(out).copy(Gio.File.new_for_path(GLib.build_filenamev([keep, who + "-" + Date.now() + ".wav"])), Gio.FileCopyFlags.OVERWRITE, null, null); } catch (e) { /* tests only */ } }
          res(out);
        });
      } catch (e) { rej(e); }
    })).finally(() => this.made.delete(key));
    this.made.set(key, p);
    return p;
  }
  // Urgent lines (the referee's count, a knockdown) go first and cut off small talk; old small talk is dropped.
  add(text, who, urgent) {
    if (!this.win.S.announcers) { this.win.status(text); return; }
    if (urgent) { this.queue = this.queue.filter(q => q.urgent); if (this.cur && this.curItem && !this.curItem.urgent) { try { this.cur.set_state(Gst.State.NULL); } catch (e) { /* done */ } const f = this.curDone; this.cur = null; if (f) f(); } this.queue.push({ text, who, urgent: true }); }
    else { if (this.queue.length >= 3) { const i = this.queue.findIndex(q => !q.urgent); if (i >= 0) this.queue.splice(i, 1); } this.queue.push({ text, who }); }
    this.pump();
  }
  busy() { return this.playing || this.queue.length > 0; }
  async pump() {
    if (this.playing) return; this.playing = true; const my = this.token;
    while (this.queue.length && my === this.token) {
      const item = this.queue.shift(); this.curItem = item; this.win.status(item.text);
      let said = false;
      if (this.usePiper()) {
        if (this.queue[0]) this.synth(this.queue[0].text, this.queue[0].who).catch(() => {});
        try {
          const path = await this.synth(item.text, item.who);
          if (my !== this.token) break;
          await new Promise(res => { if (!this.win.sounds.ok) { res(); return; } this.curDone = res; this.cur = this.win.sounds.start(path, Math.min(1.2, this.win.S.volume / 75), res); if (!this.cur) res(); });
          said = true;
        } catch (e) { if (TEST_AUDIO) log("announcer fell back: " + e); }
      }
      if (!said && my === this.token) await this.win.speaker.read(item.text, this.win.S.callRate * this.role(item.who).rate);
      this.spoken++;
    }
    this.cur = null; this.playing = false;
  }
  stop() { this.token++; this.queue.length = 0; if (this.cur) { try { this.cur.set_state(Gst.State.NULL); } catch (e) { /* done */ } } this.cur = null; this.playing = false; this.win.speaker.stop(); }
}

// Cairo pen for the field picture.
function cairoPen(cr) {
  const set = c => cr.setSourceRGB(c[0], c[1], c[2]);
  return {
    rect(x, y, w, h, c) { set(c); cr.rectangle(x, y, w, h); cr.fill(); },
    circle(x, y, r, c) { set(c); cr.newSubPath(); cr.arc(x, y, Math.max(0.5, r), 0, 2 * Math.PI); cr.fill(); },
    ring(x, y, r, c, w) { set(c); cr.setLineWidth(w || 2); cr.newSubPath(); cr.arc(x, y, Math.max(0.5, r), 0, 2 * Math.PI); cr.stroke(); },
    line(x1, y1, x2, y2, c, w) { set(c); cr.setLineWidth(w || 2); cr.setLineCap(Cairo.LineCap.ROUND); cr.moveTo(x1, y1); cr.lineTo(x2, y2); cr.stroke(); },
    poly(pts, c) { set(c); cr.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) cr.lineTo(p[0], p[1]); cr.closePath(); cr.fill(); },
    text(s, x, y, size, c, align) { set(c); cr.selectFontFace("Sans", Cairo.FontSlant.NORMAL, Cairo.FontWeight.BOLD); cr.setFontSize(Math.max(8, size)); const ext = cr.textExtents(s); cr.moveTo(align === "center" ? x - ext.width / 2 : x, y); cr.showText(s); }
  };
}

// ---- The window ---------------------------------------------------------------------------------------------------
class Win {
  constructor(app) {
    this.app = app;
    const saved = loadSave();
    this.S = fill(saved && saved.settings); this.career = KO.fixCareer(saved && saved.career);
    this.speaker = new Speaker(); this.sounds = new Sounds(this); this.booth = new Booth(this);
    this.fight = null; this.drill = null; this.timer = 0;
    this.win = new Gtk.ApplicationWindow({ application: app, title: NAME, default_width: 980, default_height: 860 });
    this.css = new Gtk.CssProvider();
    Gtk.StyleContext.add_provider_for_screen(Gdk.Screen.get_default(), this.css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
    const outer = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
    this.stack = new Gtk.Stack({ vexpand: true });
    this.statusLabel = new Gtk.Label({ label: "", wrap: true, xalign: 0, margin: 8, selectable: true, lines: 3, ellipsize: 3 });
    this.statusLabel.get_style_context().add_class("status");
    outer.pack_start(this.stack, true, true, 0); outer.pack_start(this.statusLabel, false, false, 0);
    this.win.add(outer);
    this.win.connect("key-press-event", (_w, ev) => this.onKey(ev, true));
    this.win.connect("key-release-event", (_w, ev) => this.onKey(ev, false));
    this.win.connect("set-focus", (_w, widget) => this.onFocus(widget));
    this.win.connect("delete-event", () => { this.quit(); return false; });
    this.applyStyle();
    this.homePage();
    this.win.show_all();
  }
  persist() { writeSave({ settings: this.S, career: this.career }); }
  status(t) { this.statusLabel.set_text(t); }
  say(text, urgent) { if (!text) return; this.status(text); if (this.S.speech) this.speaker.say(text, urgent, this.S.rate); }
  name(w, name, desc) { const acc = w.get_accessible(); if (acc) { if (name) Atk.Object.prototype.set_name.call(acc, name); if (desc) Atk.Object.prototype.set_description.call(acc, desc); } if (desc) w.set_tooltip_text(desc); return w; }
  button(label, fn, desc) { const b = Gtk.Button.new_with_mnemonic(label); b.get_child().set_line_wrap(true); b.connect("clicked", () => { this.sounds.play("click", 0.4); fn(); }); return this.name(b, label.replace(/_(?!_)/g, "").replace(/__/g, "_"), desc); }
  label(text, cls, focusable) { const l = new Gtk.Label({ label: text, wrap: true, xalign: 0, selectable: !!focusable, can_focus: !!focusable }); if (cls) l.get_style_context().add_class(cls); if (focusable) this.name(l, text); return l; }
  page(id, title, widgets, focus, back) {
    const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 8, margin: 16 });
    box.pack_start(this.label(title, "title"), false, false, 0);
    for (const w of widgets) if (w) box.pack_start(w, false, false, 0);
    const scroll = new Gtk.ScrolledWindow({ hscrollbar_policy: Gtk.PolicyType.NEVER }); scroll.add(box);
    const old = this.stack.get_children(); this.stack.add_named(scroll, id + Date.now()); scroll.show_all(); this.stack.set_visible_child(scroll);
    for (const c of old) this.stack.remove(c);
    this.pageId = id; this.back = back || null; this.win.set_title(title + " - " + NAME);
    if (focus) { this.quiet = true; focus.grab_focus(); this.quiet = false; }
  }
  onFocus(w) {
    if (!w || this.quiet || !this.S.speech || !this.S.speakMenus || this.fight || this.drill) return;
    const acc = w.get_accessible(); let t = acc ? Atk.Object.prototype.get_name.call(acc) || "" : "";
    if (w instanceof Gtk.CheckButton) t += w.get_active() ? ", on" : ", off";
    if (w instanceof Gtk.ComboBoxText) t += ", " + (w.get_active_text() || "");
    if (t) this.speaker.say(t, true, this.S.rate);
  }
  applyStyle() {
    const size = this.S.large ? 24 : 17;
    const colors = this.S.contrast
      ? "window, scrolledwindow, viewport, box, label { background: #000; color: #fff; } button, combobox button, entry { background: #000; color: #ffde00; border: 3px solid #ffde00; } button:focus { background: #ffde00; color: #000; } button label { background: transparent; color: inherit; }"
      : "window, viewport { background: #f7f2f2; color: #221315; } button { background: #fff; border: 2px solid #9b1c1c; border-radius: 12px; } button:focus { background: #fbe9e9; outline: 4px solid #1d4ed8; } .status { background: #f3dede; } .main { background: #9b1c1c; } .main label { color: #fff; }";
    this.css.load_from_data(`* { font-size: ${size}px; } .title { font-size: ${size + 10}px; font-weight: bold; } .money { font-size: ${size + 3}px; font-weight: bold; } button { padding: 8px; } ${colors}`);
  }
  check(label, on, fn) { const c = Gtk.CheckButton.new_with_mnemonic(label); c.set_active(!!on); this.name(c, label.replace(/_/g, "")); c.connect("toggled", () => { fn(c.get_active()); this.persist(); }); return c; }
  choose(label, options, value, fn) {
    const box = new Gtk.Box({ spacing: 8 }), combo = new Gtk.ComboBoxText(), l = Gtk.Label.new_with_mnemonic(label);
    for (const [id, text] of options) combo.append(String(id), text);
    if (!combo.set_active_id(String(value))) combo.set_active(0);
    l.set_mnemonic_widget(combo); this.name(combo, label.replace(/_/g, "").replace(/:$/, ""));
    combo.connect("changed", () => { fn(combo.get_active_id()); this.persist(); });
    box.pack_start(l, false, false, 0); box.pack_start(combo, false, false, 0); return box;
  }
  // ---- Making your boxer
  newBoxerPage() {
    const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 4 }), e = new Gtk.Entry({ text: this.career ? this.career.name : "", max_length: 30 }), l = Gtk.Label.new_with_mnemonic("Your boxer's _name:");
    l.set_xalign(0); l.set_mnemonic_widget(e); this.name(e, "Your boxer's name"); box.pack_start(l, false, false, 0); box.pack_start(e, false, false, 0);
    let stance = "orthodox";
    const make = this.button("_Start my career", () => { const n = e.get_text().trim() || "Kid Sona"; this.career = KO.newCareer(n, stance, (Date.now() & 0x7fffffff) || 1); this.persist(); this.sounds.play("bell"); this.homePage("Welcome to the fight game, " + n + ". Your first bout is on " + KO.CIRCUITS[0].name + "."); });
    make.get_style_context().add_class("main"); e.connect("activate", () => make.clicked());
    this.makeButton = make; this.nameEntry = e;
    this.page("newboxer", "Your boxer", [this.label("Welcome to Sona Knockout! Make your boxer. You start on the amateur circuit and fight your way to a world title."), box,
      this.choose("S_tance:", [["orthodox", "Orthodox: left hand forward"], ["southpaw", "Southpaw: right hand forward"]], stance, v => { stance = v; }),
      this.choose("_How hard:", Object.keys(KO.LEVELS).map(k => [k, KO.LEVELS[k].name]), this.S.level, v => { this.S.level = v; }),
      make, this.career ? this.button("_Back", () => this.homePage()) : null], e, this.career ? () => this.homePage() : null);
    this.say("Welcome to Sona Knockout! Type your boxer's name, choose a stance and how hard, then Start my career.", true);
  }
  // ---- Home
  homePage(note) {
    this.stopAll();
    if (!this.career) { this.newBoxerPage(); return; }
    const c = this.career, opp = KO.nextOpponent(c), ci = KO.CIRCUITS[c.circuit];
    const next = KO.careerOver(c) ? "You are the world champion! Defend your title in a quick fight, or start a new career." : "Next fight: " + opp.name + ", " + opp.nick + ", a " + KO.STYLES[opp.style].name + ". " + ci.rounds + " rounds on " + ci.name + ".";
    const fightB = KO.careerOver(c) ? null : this.button("_1. Fight " + opp.name, () => this.beforeFight(() => this.startFight(opp, false)), "Key 1");
    if (fightB) fightB.get_style_context().add_class("main");
    const hist = c.history.length ? c.history.map((h, i) => (i + 1) + ". " + (h.result === "you" ? "Won" : h.result === "them" ? "Lost" : "Drew") + " against " + h.opp + " by " + h.how + " in round " + h.round + ".") : ["No fights yet."];
    const items = [this.label(KO.record(c) + ". $" + c.money + ". Gym sessions before the fight: " + c.energy + ".", "money", true), this.label(next, "", true), fightB,
      this.button("_2. Gym: train (" + c.energy + " sessions left)", () => this.gymPage(), "Key 2"),
      this.button("_3. Rest a week", () => { const t = KO.rest(c); this.persist(); this.homePage(t); }, "Key 3"),
      this.button("_4. Shop: gear", () => this.shopPage(), "Key 4"),
      this.button("_5. My record and profile", () => this.listPage("My boxer", KO.profile(c).concat(["", "Fight history:"], hist)), "Key 5"),
      this.button("_6. Quick fight: an exhibition, nothing at stake", () => this.beforeFight(() => this.quickPage()), "Key 6"),
      this.button("_8. Tutorial: learn to box, step by step, with your trainer" + (c.tutorial ? "" : " (start here!)"), () => this.startTutorial(() => this.homePage()), "Key 8"),
      this.button("_7. Settings", () => this.settingsPage(), "Key 7"), this.button("_Help", () => this.helpPage(), "F1"),
      this.button("Start a _new career", () => this.newBoxerPage()), this.button("_Quit", () => this.quit())];
    this.page("home", c.name, items, fightB || items[3]);
    this.say((note ? note + " " : "") + c.name + ". " + KO.record(c) + ". " + next + " Press 1 to fight, 2 for the gym.", true);
  }
  listPage(title, lines, back) {
    const b = this.button("_Back", back || (() => this.homePage()));
    this.page("list", title, lines.map(l => this.label(l || " ", "", !!l)).concat([b]), b, back || (() => this.homePage()));
    this.say(title + ". " + lines.slice(0, 2).join(" ") + " Press Shift Tab to read on.", true);
  }
  quickPage() {
    const rng = KO.makeRng(Date.now() & 0x7fffffff);
    const picks = [["An _easy opponent", 30], ["A _tough opponent", 55], ["A _world-class opponent", 80]].map(([label, lvl]) => this.button(label, () => { const o = KO.newOpponent(rng, lvl, {}); o.circuit = lvl > 70 ? 3 : lvl > 50 ? 2 : 1; this.startFight(o, false, true); }));
    this.page("quick", "Quick fight", [this.label("An exhibition: it does not count on your record and pays nothing. 3 rounds.")].concat(picks, [this.button("_Back", () => this.homePage())]), picks[0], () => this.homePage());
    this.say("Quick fight. Choose your opponent.", true);
  }
  // ---- Fights and drills share the same screen layout
  arena(id, title, buttonsFor, drawFn, extra, back) {
    const da = new Gtk.DrawingArea({ height_request: 460, hexpand: true, can_focus: true });
    this.name(da, "The picture. Everything on it is also spoken.");
    da.connect("draw", (_w, cr) => { if (this.S.pictures) drawFn(cairoPen(cr), da.get_allocated_width(), da.get_allocated_height()); cr.$dispose(); return false; });
    const flow = new Gtk.FlowBox({ selection_mode: Gtk.SelectionMode.NONE, max_children_per_line: 5, min_children_per_line: 2, homogeneous: true });
    this.liveButtons = buttonsFor().map((def, i) => { const b = new Gtk.Button({ label: def.label }); b.get_child().set_line_wrap(true); b.connect("clicked", () => this.act(i)); this.name(b, def.label); flow.add(b); return b; });
    this.liveButtonsFor = buttonsFor;
    this.page(id, title, [this.S.pictures ? da : null, flow, extra], this.liveButtons[0], back);
    this.area = da;
  }
  startFight(opp, sparring, quick) {
    this.speaker.stop(); this.booth.stop(); this.drill = null;
    const f = KO.newFight(this.career, opp, { level: this.S.level, roundLen: this.S.roundLen, sparring: !!sparring, rounds: quick ? 3 : undefined, seed: (Date.now() & 0x7fffffff) || 1 });
    f.quick = !!quick; this.fight = f;
    this.arena("fight", f.sparring ? "Sparring" : f.you.s.name + " against " + f.them.s.name, () => KO.fightButtons(f), (p, w, h) => KOD.ring(p, f, w, h, this.S.contrast),
      this.button("_Leave the fight (Escape)", () => this.leaveFight()), () => this.leaveFight());
    this.run(KO.fightStart(f));
    this.go();
  }
  startDrill(id) {
    this.speaker.stop(); this.booth.stop(); this.fight = null;
    const d = KO.newDrill(this.career, id, (Date.now() & 0x7fffffff) || 1); this.drill = d;
    this.arena("drill", KO.DRILLS[id].name, () => KO.drillButtons(d), (p, w, h) => KOD.drill(p, d, w, h, this.S.contrast), this.button("_Stop (Escape)", () => this.gymPage()), () => this.gymPage());
    this.run(KO.drillStart(d));
    this.go();
  }
  go() { this.last = GLib.get_monotonic_time(); if (!this.timer) this.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 15, () => this.tick()); }
  act(i) { const def = this.liveButtonsFor ? this.liveButtonsFor()[i] : null; if (def) this.key(def.action); }
  key(a) { if (this.fight) this.run(KO.fightKey(this.fight, a)); else if (this.drill) this.run(KO.drillKey(this.drill, a)); else if (this.tut) this.run(KO.tutorialKey(this.tut, a)); }
  // ---- The tutorial, offered before the first fight
  beforeFight(go) {
    const c = this.career; if (c.tutorial || c.skippedTutorial) { go(); return; }
    const take = this.button("_Take the tutorial with your trainer (about five minutes)", () => this.startTutorial(go)); take.get_style_context().add_class("main");
    this.page("offer", "Before your first fight", [this.label("Your trainer can teach you every sound and every key, one step at a time, before you step into the ring. You can take it again any time from the home screen.", "", true),
      take, this.button("_Skip it and go to the arena", () => { c.skippedTutorial = true; this.persist(); go(); }), this.button("_Back", () => this.homePage())], take, () => this.homePage());
    this.say("Before your first fight: would you like the tutorial with your trainer? It teaches every sound and key. Take the tutorial, or skip it and go to the arena.", true);
  }
  startTutorial(after) {
    this.speaker.stop(); this.booth.stop(); this.fight = null; this.drill = null;
    const x = KO.newTutorial(this.career); x.after = after; this.tut = x;
    const flow = new Gtk.FlowBox({ selection_mode: Gtk.SelectionMode.NONE, max_children_per_line: 5, min_children_per_line: 2, homogeneous: true });
    this.liveButtonsFor = () => KO.tutorialButtons(x);
    this.liveButtons = KO.tutorialButtons(x).map((def, i) => { const b = new Gtk.Button({ label: def.label }); b.get_child().set_line_wrap(true); b.connect("clicked", () => this.act(i)); this.name(b, def.label); flow.add(b); return b; });
    const leave = () => { this.stopAll(); this.tut = null; this.homePage(); };
    this.page("tutorial", "Tutorial with your trainer", [this.label("Listen to your trainer and press the key they ask for. R repeats. Escape leaves the tutorial.", "", true), flow, this.button("_Leave the tutorial (Escape)", leave)], this.liveButtons[0], leave);
    this.area = null;
    this.run(KO.tutorialStart(x));
    this.go();
  }
  tick() {
    if (!this.fight && !this.drill && !this.tut) { this.timer = 0; return false; }
    const now = GLib.get_monotonic_time(), dt = Math.min(0.1, (now - this.last) / 1e6); this.last = now;
    if (this.fight) this.run(KO.fightTick(this.fight, dt, this.booth.busy())); else if (this.drill) this.run(KO.drillTick(this.drill, dt, this.booth.busy())); else this.run(KO.tutorialTick(this.tut, dt, this.booth.busy()));
    return true;
  }
  run(evs) {
    for (const e of evs) {
      if (e.sound) this.sounds.play(e.sound, e.vol, e.pan);
      if (e.tone !== undefined) this.sounds.tone(e.tone);
      if (e.crowd !== undefined) this.sounds.crowd(this.fight && this.fight.sparring ? 0 : e.crowd);
      if (e.music) this.sounds.music(e.music);
      if (e.say) { if (e.who === "help") this.say(e.say, e.urgent); else this.booth.add(e.say, e.who, e.urgent); }
    }
    if ((this.pageId === "fight" || this.pageId === "drill" || this.pageId === "tutorial") && this.liveButtonsFor) {
      this.liveButtonsFor().forEach((def, i) => { const b = this.liveButtons[i]; if (b && b.get_label() !== def.label) { b.set_label(def.label); this.name(b, def.label); } });
      if (this.area) this.area.queue_draw();
    }
    const f = this.fight, d = this.drill, x = this.tut;
    if (x && x.over && !x.shown) { x.shown = true; this.persist(); const wait = () => { if (this.tut !== x) return false; if (this.booth.busy()) return true; this.stopAll(); this.tut = null; x.after(); return false; }; GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, wait); }
    if (f && f.over && !f.shown) { f.shown = true; this.persist(); GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2500, () => { if (this.fight === f) this.afterFight(); return false; }); }
    if (d && d.over && !d.shown) { d.shown = true; this.persist(); GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => { if (this.drill === d) this.gymPage(d.summary); return false; }); }
  }
  stopAll() { if (this.timer) GLib.source_remove(this.timer); this.timer = 0; this.booth.stop(); this.sounds.crowd(0); }
  leaveFight() { const f = this.fight; this.stopAll(); this.fight = null; this.homePage(f && !f.over ? "The fight was called off. Nothing counts." : undefined); }
  afterFight() {
    const f = this.fight; this.stopAll(); this.fight = null;
    const title = f.result === "you" ? "You win by " + f.how + "!" : f.result === "them" ? "You lose by " + f.how + "." : "A draw.";
    const next = this.button(f.sparring ? "_Back to the gym" : "_Home", () => f.sparring ? this.gymPage() : this.homePage());
    next.get_style_context().add_class("main");
    this.page("after", title, [this.label(f.summary, "", true), this.label("Money: $" + this.career.money + ". " + KO.record(this.career) + ".", "money", true), next], next, () => this.homePage());
  }
  // ---- The gym and the shop
  gymPage(note) {
    this.stopAll(); this.fight = null; this.drill = null;
    const c = this.career, out = c.energy <= 0;
    const items = Object.keys(KO.DRILLS).map(id => { const D = KO.DRILLS[id]; return this.button(D.name + ": builds " + D.stat + (c.drills[id] ? ", best " + c.drills[id] + "%" : ""), () => {
      if (out) { this.sounds.play("tired"); this.say("You're worn out. Rest a week, or go fight.", true); return; }
      if (id === "sparring") this.startFight(Object.assign(KO.newOpponent(KO.makeRng(Date.now() & 0x7fffffff), Math.max(25, c.defense), {}), { circuit: 0 }), true); else this.startDrill(id);
    }); });
    this.gymButtons = items;
    this.page("gym", "The gym", [this.label(out ? "No sessions left. Rest a week, or go fight." : c.energy + " sessions left before your next fight.", "money", true)].concat(items, [this.button("_Rest a week", () => { KO.rest(c); this.persist(); this.gymPage("You rest. 3 sessions."); }), this.button("_Back", () => this.homePage())]), items[0], () => this.homePage());
    this.say((note ? note + " " : "") + "The gym. " + (out ? "You have no sessions left. Rest a week, or go fight." : c.energy + " sessions left. Choose a drill."), true);
  }
  shopPage(note) {
    const c = this.career;
    const items = KO.GEAR.map(g => this.button(g.name + ", $" + g.price + (c.gear.indexOf(g.id) >= 0 ? ", you have it" : "") + ": " + g.about, () => { const err = KO.buy(c, g.id); this.persist(); if (err) { this.sounds.play("tired"); this.shopPage(err); } else { this.sounds.play("bell", 0.4); this.shopPage("You bought " + g.name + "."); } }));
    this.shopButtons = items;
    this.page("shop", "The shop", [this.label("You have $" + c.money + ".", "money", true)].concat(items, [this.button("_Back", () => this.homePage())]), items[0], () => this.homePage());
    this.say((note ? note + " " : "") + "The shop. You have " + c.money + " dollars.", true);
  }
  // ---- Settings and help
  settingsPage() {
    const S = this.S;
    const first = this.choose("_How hard:", Object.keys(KO.LEVELS).map(k => [k, KO.LEVELS[k].name]), S.level, v => { S.level = v; });
    const piperNote = this.booth.piper ? null : this.label("The natural AI voices (Piper) are not installed, so your computer's voice calls the fight. Run the Linux installer again to add them.", "", true);
    this.page("settings", "Settings", [first, this.choose("_Round length:", [[60, "1 minute"], [120, "2 minutes"], [180, "3 minutes, like the pros"]], S.roundLen, v => { S.roundLen = +v; }),
      this.check("_Announcers and the referee speak", S.announcers, v => { S.announcers = v; }), piperNote,
      this.check("Use the natural AI _voices (Piper). They download the first time, 60 to 120 MB each.", S.piper, v => { S.piper = v; })]
      .concat(ROLES.map(r => this.choose(r.name + "'s voice:", PIPER_VOICES, S.voices[r.id], v => { S.voices[r.id] = v; this.booth.add("This is " + r.name.toLowerCase() + ".", r.id); })),
        [this.choose("Announcers' _speed:", [[0.85, "Slow"], [1, "Normal"], [1.15, "Fast"], [1.3, "Very fast"]], S.callRate, v => { S.callRate = +v; }),
          this.check("Sound _effects", S.sounds, v => { S.sounds = v; }), this.choose("Sound v_olume:", [[50, "Quiet"], [70, "Medium"], [85, "Loud"], [100, "Loudest"]], S.volume, v => { S.volume = +v; this.sounds.play("hit_head"); }),
          this.check("_Crowd noise", S.crowd, v => { S.crowd = v; }), this.choose("Crowd vol_ume:", [[20, "Quiet"], [40, "Medium"], [60, "Loud"]], S.crowdVolume, v => { S.crowdVolume = +v; }),
          this.check("_Music", S.music, v => { S.music = v; }),
          this.check("App voice reads _help and menus (turn off if your screen reader does)", S.speech, v => { S.speech = v; if (!v) this.speaker.stop(); }),
          this.check("Read _buttons aloud as I move", S.speakMenus, v => { S.speakMenus = v; }),
          this.check("Show the _pictures", S.pictures, v => { S.pictures = v; }), this.check("_Large text", S.large, v => { S.large = v; this.applyStyle(); }), this.check("High con_trast", S.contrast, v => { S.contrast = v; this.applyStyle(); }),
          this.button("_Back", () => this.homePage())]), first, () => this.homePage());
    this.say("Settings. Changes are saved by themselves.", true);
  }
  helpPage() {
    const b = this.button("_Back", () => this.homePage());
    this.page("help", "Help", KO.HELP_TEXT.split("\n\n").map(t => this.label(t, "", true)).concat([this.label("Sounds: " + Object.keys(SK.GUIDE).map(k => SK.GUIDE[k]).join("; ") + ".", "", true), b]), b, () => this.homePage());
    this.say("Help. Press Shift Tab to read it, or Escape to go back.", true);
  }
  // ---- Keys
  onKey(ev, down) {
    const name = Gdk.keyval_name(ev.get_keyval()[1]) || "", S = this.S;
    const live = this.pageId === "fight" || this.pageId === "drill" || this.pageId === "tutorial";
    if (!down) { if (live && name === "space" && this.fight && this.fight.phase === "round") { this.key("blockOff"); return true; } return false; }
    if (name === "F1") { this.helpPage(); return true; }
    if (name === "F2") { S.speech = !S.speech; this.persist(); this.speaker.say(S.speech ? "App voice on." : "App voice off.", true, S.rate); return true; }
    if (name === "F3") { S.sounds = !S.sounds; this.persist(); this.say(S.sounds ? "Sounds on." : "Sounds off.", true); return true; }
    if (name === "F4") { S.crowd = !S.crowd; this.persist(); this.sounds.crowd(S.crowd ? 0.5 : 0); this.say(S.crowd ? "Crowd on." : "Crowd off.", true); return true; }
    if (name === "Escape") { if (this.back) this.back(); return true; }
    if (this.win.get_focus() instanceof Gtk.Entry) return false;
    if (ev.get_state()[1] & (Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.MOD1_MASK)) return false;
    const k = name.length === 1 ? name.toLowerCase() : name;
    if (this.pageId === "home" && this.career) {
      const c = this.career, map = { "1": () => !KO.careerOver(c) && this.beforeFight(() => this.startFight(KO.nextOpponent(c), false)), "2": () => this.gymPage(), "4": () => this.shopPage(), "6": () => this.beforeFight(() => this.quickPage()), "7": () => this.settingsPage(), "8": () => this.startTutorial(() => this.homePage()) };
      if (map[k]) { map[k](); return true; } return false;
    }
    if (!live) return false;
    if (this.held && this.held === name) return true;   // a key held down repeats; count it once
    this.held = name; GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => { this.held = null; return false; });
    if (k === "space" || k === "Return" || k === "KP_Enter") { this.key(this.fight && this.fight.phase === "round" && k === "space" ? "blockOn" : "space"); return true; }
    if (this.tut && k === "r") { this.key("repeat"); return true; }
    const map = { j: "jab", k: "cross", u: "hook", i: "hook2", o: "upper", m: "body", c: "clinch", s: "status", Left: "slipL", Right: "slipR", Down: "duck", Up: "forward", Page_Down: "back", Shift_L: "lean", Shift_R: "lean" };
    if (map[k]) { this.key(map[k]); return true; }
    return false;
  }
  quit() { this.stopAll(); this.sounds.stopAll(); this.speaker.close(); this.persist(); this.win.destroy(); }
}

// A check for tests: a boxer, a fight played by a simple plan, a drill, the shop and every page.
async function selfTest(w) {
  const must = (ok, what) => { if (!ok) throw new Error(what); };
  const pause = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { r(); return false; }));
  const shots = GLib.getenv("BP_SHOTS");
  const shot = async name => { if (!shots) return; await pause(300); while (Gtk.events_pending()) Gtk.main_iteration(); const gw = w.win.get_window(), pb = Gdk.pixbuf_get_from_window(gw, 0, 0, gw.get_width(), gw.get_height()); if (pb) pb.savev(GLib.build_filenamev([shots, name + ".png"]), "png", [], []); };
  w.newBoxerPage(); w.nameEntry.set_text("Test Kid"); w.makeButton.clicked(); must(w.career && w.career.name === "Test Kid", "boxer"); await shot("l1-home");
  w.beforeFight(() => {}); must(w.pageId === "offer", "the tutorial is offered first");
  w.startTutorial(() => w.homePage());
  for (let i = 0; i < 4000 && w.tut && !w.tut.over; i++) {
    const x = w.tut, st = KO.TUTORIAL[x.step];
    if (x.phase === "wait") { for (let n = 0; n < (st.times || 1); n++) w.key(st.want[0]); if (st.then) w.key(st.then[0]); }
    if (x.phase === "practice" && x.practice.att && !x.practice.att.done) { const kk = x.practice.att.kind; w.key(kk === "jab" || kk === "cross" ? "slipL" : kk === "upper" ? "lean" : kk === "body" ? "blockOn" : "duck"); }
    w.booth.stop(); w.run(KO.tutorialTick(x, 0.3, false)); await pause(5);
  }
  must(w.career.tutorial === true, "tutorial finished"); await pause(1200); must(w.pageId === "home", "home after the tutorial " + w.pageId);
  const calls = parseInt(GLib.getenv("BP_SELFTEST_CALLS") || "0", 10);
  w.startFight(KO.nextOpponent(w.career), false); const f = w.fight; f.roundLen = 20;
  if (calls) for (let i = 0; i < 2400 && w.booth.spoken < calls; i++) await pause(50);
  for (let i = 0; i < (calls ? 40000 : 6000) && !f.over; i++) {
    if (!calls) { w.booth.stop(); if (f.phase !== "round" && f.phase !== "down") w.run(KO.fightTick(f, 0.5, false)); }
    if (f.phase === "down" && f.down && f.down.mine) w.key("space");
    if (f.attack && f.attack.at - f.t < 0.3 && !f.you.def) w.key(f.attack.kind === "upper" ? "lean" : /hook/.test(f.attack.kind) ? "duck" : "slipL");
    if (i % 7 === 0) w.key(["jab", "cross", "hook", "body"][i % 4]);
    if (i === 150) await shot("l2-fight");
    await pause(10);
  }
  must(f.over, "the fight ended"); await pause(2700); must(w.pageId === "after", "after page " + w.pageId); await shot("l3-after");
  w.gymPage(); w.gymButtons[0].clicked(); w.key("space"); const d = w.drill; d.len = 2; await pause(600); await shot("l4-drill");
  for (let i = 0; i < 300 && !d.over; i++) await pause(10);
  await pause(1700); must(w.pageId === "gym", "back at the gym");
  w.career.money += 1000; w.shopPage(); w.shopButtons[0].clicked(); must(w.career.gear.indexOf("gloves") >= 0, "gloves");
  w.quickPage(); w.settingsPage(); w.helpPage(); w.homePage();
  must(GLib.file_test(SAVE, GLib.FileTest.EXISTS), "saved");
  print("SELFTEST OK " + KO.record(w.career));
  w.quit();
}
const app = new Gtk.Application({ application_id: APP_ID, flags: Gio.ApplicationFlags.FLAGS_NONE });
let main = null;
app.connect("activate", () => {
  if (main) { main.win.present(); return; }
  main = new Win(app);
  if (GLib.getenv("BP_SELFTEST")) GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => { selfTest(main).catch(e => { print("SELFTEST FAILED " + e + "\n" + e.stack); main.quit(); }); return false; });
});
app.run([System.programInvocationName].concat(ARGV));
