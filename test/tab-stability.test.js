// Tabs and video on the Chromium host, after users reported Atlas "crashing"
// with several tabs and videos open. Measured on LuneOS (a3-2015, q25, VM):
//  - a page whose renderer died stayed white or frozen for good: Atlas never
//    listened for browser_shell's "exit". The whole Atlas window stops
//    presenting until a page is loaded into the dead view, so the answer is a
//    reload, and on a repeat Atlas's own page in that view, not a panel over it;
//  - pageContents.deactivate() DESTROYS the page, and Atlas used it as "pause"
//    on every card switch and screen-off, and on the tab it had just opened,
//    because a pane transition between two tabs deactivated the active one;
//  - closing a tab threw from a destroyed view mid-transition, which left the
//    next tab hidden; closing a background tab switched to another page.
// Run with: node test/tab-stability.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function load(files, extra) {
	const kinds = {};
	const sandbox = Object.assign({
		$L: (s) => s,
		enyo: {
			kind: (def) => { kinds[def.name] = def; },
			macroize: (s, map) => s.replace(/\{\$(\w+)\}/g, (m, k) => map[k]),
			warn: () => {},
			log: () => {},
			keyboard: { setResizesWindow: () => {} },
			clone: (o) => Object.assign({}, o),
			mixin: (a, b) => Object.assign(a, b),
			asyncMethod: () => {},
		},
		__atlasChromium: true,
		console: console,
		setTimeout: () => 0,
	}, extra || {});
	sandbox.window = sandbox;
	vm.createContext(sandbox);
	for (const f of files) {
		vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "source", f), "utf8"), sandbox);
	}
	return { kinds, sandbox };
}

// --- a dead renderer ---------------------------------------------------------
// The engine as the WebView sees it: a shell window, and PageViews whose
// pageContents record what is asked of them and keep their event handlers.
const shellLog = [];
function fakePageContents() {
	const pc = { handlers: {}, calls: [] };
	pc.on = (name, fn) => { pc.handlers[name] = fn; };
	for (const m of ["reload", "loadURL", "activate", "deactivate", "suspendDOM", "resumeDOM",
		"suspendMedia", "resumeMedia", "closeNow"]) {
		pc[m] = (...a) => pc.calls.push([m].concat(a));
	}
	pc.emit = (name, ...a) => pc.handlers[name] && pc.handlers[name](...a);
	return pc;
}
function FakePageView() {
	this.pageContents = fakePageContents();
	this.visible = [];
	this.setVisible = (v) => this.visible.push(v);
	this.setBounds = () => {};
}
// Timers are queued and run by the test, in the order the device would run them.
const timers = [];
function runTimers() { while (timers.length) { timers.shift()(); } }
// The page's words come from LoadErrorView, as in the app.
const levKind = load(["LoadErrorView.js"]).kinds.LoadErrorView;
function LoadErrorView() {}
LoadErrorView.prototype = levKind;
const engine = load(["engine/ChromiumWebView.js"], {
	setTimeout: (fn) => { timers.push(fn); return timers.length; },
	PageView: FakePageView,
	LoadErrorView: LoadErrorView,
	shell: { shellWindow: { pageView: {
		addChildView: (v) => shellLog.push(["add", v]),
		removeChildView: (v) => shellLog.push(["remove", v]),
	} } },
});
const webViewDef = engine.kinds["enyo.WebView"];

function engineView() {
	const self = Object.assign(Object.create(null), webViewDef, {
		showing: true, url: "https://video.example/watch",
		errors: [], titles: [], loads: [],
		scheduleBoundsSync() {}, refreshNavState() {}, error() {},
		doError(code, msg, url) { this.errors.push([code, msg, url]); },
		doErrorCleared() {},
		doLoadStarted() { this.loads.push("started"); }, doLoadStopped() { this.loads.push("stopped"); },
		doLoadComplete() { this.loads.push("complete"); }, doLoadProgress() { this.loads.push("progress"); },
		doPageTitleChanged(t, u) { this.titles.push([t, u]); },
		installInputBridge() {},
	});
	self.createPageView();
	runTimers();
	return self;
}
const decode = (u) => decodeURIComponent(u.replace(/^data:text\/html;charset=utf-8,/, ""));

{
	const self = engineView();
	const pc = self.pageContents;
	assert.strictEqual(typeof pc.handlers.exit, "function", "Atlas listens for the renderer's exit");
	self._navigated = true;
	self.requestedUrl = "https://video.example/watch";
	pc.emit("exit", "crashed");
	assert.deepStrictEqual(pc.calls, [["reload"]], "first death: the page is loaded again");
	assert.strictEqual(self.errors.length, 0, "quietly");

	// Dying again at once: Atlas's own page, loaded INTO the dead view (the only
	// thing that makes the Atlas window present frames again), not a reload loop.
	pc.calls.length = 0;
	pc.emit("exit", "oom");
	assert.strictEqual(pc.calls.length, 1);
	assert.strictEqual(pc.calls[0][0], "loadURL");
	const gone = pc.calls[0][1];
	assert.ok(self.isGonePage(gone), "recognisable as Atlas's page");
	const html = decode(gone);
	assert.ok(html.indexOf("This Page Stopped Working") >= 0, "LoadErrorView's words");
	assert.ok(/memory/.test(html), "the oom hint");
	assert.ok(html.indexOf('href="https://video.example/watch"') >= 0, "Try Again goes back to the page");
	assert.strictEqual(self.errors.length, 0, "no panel over a dead view");
	assert.ok(!shellLog.some((e) => e[0] === "remove"), "the view stays; only its page changes");

	// Its loading, title and commit are not the site's: no progress bar, no
	// address bar or history entry, no re-issue of the page that died.
	pc.emit("did-start-loading");
	pc.emit("load-progress-changed", 0.5);
	pc.emit("page-title-updated", "This Page Stopped Working");
	pc.emit("did-finish-navigation", gone);
	pc.emit("did-finish-load");
	pc.emit("did-stop-loading");
	runTimers();
	self.onPageUrl({ href: gone, title: "This Page Stopped Working" });
	assert.deepStrictEqual(self.loads, []);
	assert.deepStrictEqual(self.titles, []);
	assert.strictEqual(self.url, "https://video.example/watch", "the address bar keeps the page");
	assert.strictEqual(pc.calls.length, 1, "nothing re-issued");

	// Reload on Atlas's page means: try the page that died.
	self.callBrowserAdapter("reloadPage", []);
	assert.deepStrictEqual(pc.calls[pc.calls.length - 1], ["loadURL", "https://video.example/watch"]);
	pc.emit("did-finish-navigation", "https://video.example/watch");
	assert.strictEqual(self._goneUrl, "", "a real page again");
	pc.emit("did-start-loading");
	assert.deepStrictEqual(self.loads, ["started"], "its loads are the site's again");

	// Long after (the code runs in its own context, so age the stamp, not the
	// clock): one more quiet reload.
	pc.calls.length = 0;
	self._goneAt -= webViewDef.PAGE_GONE_WINDOW_MS + 1;
	pc.emit("exit", "killed");
	assert.deepStrictEqual(pc.calls, [["reload"]]);
}
{
	// Died before anything committed: nothing to reload, so load what was asked for.
	const self = engineView();
	self.requestedUrl = "https://video.example/first";
	self.pageContents.emit("exit", "crashed");
	assert.deepStrictEqual(self.pageContents.calls, [["loadURL", "https://video.example/first"]]);
}
{
	// A URL is text in that page, never markup; and only a web URL gets a link.
	const self = engineView();
	const html = decode(self.gonePageUrl('https://x.example/"><script>alert(1)</script>', "crashed"));
	assert.ok(html.indexOf("<script>alert") < 0, "escaped");
	assert.ok(html.indexOf('href="https://x.example/&quot;&gt;&lt;script&gt;') >= 0,
		"a quote cannot end the href early");
	assert.ok(decode(self.gonePageUrl("javascript:alert(1)", "crashed")).indexOf("<a ") < 0);
}
{
	// A playing video goes with the renderer (it held the screen on).
	const self = engineView();
	self._navigated = true;
	self._videoPlaying = true;
	self.pageContents.emit("exit", "crashed");
	assert.strictEqual(self._videoPlaying, false);
}
{
	// A page view torn down on purpose is no crash, and its late events are ignored.
	const self = engineView();
	const pc = self.pageContents;
	self.teardownPageView();
	pc.emit("exit", "normal");
	pc.emit("close");
	assert.deepStrictEqual(pc.calls, [["closeNow"]]);
	assert.strictEqual(self.errors.length, 0);
}

// --- pause is not discard ----------------------------------------------------
{
	const self = engineView();
	const calls = self.pageContents.calls;
	self.callBrowserAdapter("deactivate", []);
	assert.ok(!calls.some((c) => c[0] === "deactivate"),
		"card to the background / screen off must not destroy the page: " + JSON.stringify(calls));
	assert.deepStrictEqual(calls, [["suspendMedia"], ["suspendDOM"]]);
	calls.length = 0;
	self.callBrowserAdapter("activate", []);
	assert.deepStrictEqual(calls[0], ["activate"], "activate first: it rebuilds a discarded tab");
}
{
	// A background tab is discarded, but not suspended first (the engine resumes a
	// suspended page before deactivating it, to avoid a crash).
	const self = engineView();
	const calls = self.pageContents.calls;
	self.setEngineActive(false);
	assert.deepStrictEqual(calls, [["suspendMedia"], ["deactivate"]]);
	calls.length = 0;
	self.setEngineActive(true);
	assert.deepStrictEqual(calls, [["activate"], ["resumeDOM"], ["resumeMedia"]]);
}

// --- the panel's words ---------------------------------------------------------
{
	const view = load(["LoadErrorView.js"]).kinds.LoadErrorView;
	assert.strictEqual(view.PAGE_GONE, webViewDef.PAGE_GONE, "both sides use the same code");
	const oom = view.describe.call(view, view.PAGE_GONE, "https://video.example/w", "oom");
	assert.strictEqual(oom.title, "This Page Stopped Working");
	assert.ok(oom.message.indexOf("video.example") >= 0, oom.message);
	assert.ok(/memory/.test(oom.hint), oom.hint);
	const killed = view.describe.call(view, view.PAGE_GONE, "https://video.example/w", "killed");
	assert.ok(/probably/.test(killed.hint), "a SIGKILL is not stated as memory: " + killed.hint);
	const crashed = view.describe.call(view, view.PAGE_GONE, "https://video.example/w", "crashed");
	assert.ok(!/memory/.test(crashed.hint), "no memory guess for a plain crash: " + crashed.hint);
	assert.strictEqual(crashed.settingsAppId, "");
	// Still a net error for everything else.
	assert.strictEqual(view.describe.call(view, -106, "").title, "No Internet Connection");
}

// --- the tab layer -------------------------------------------------------------
// TabLayer extends enyo.BrowserApp.prototype in place; give it one to extend.
function tabApp() {
	const calls = [];
	const proto = {
		kindComponents: [{ name: "pane", kind: "Pane", components: [{ name: "browser", kind: "Browser" }] }],
		browserHidden() { calls.push(["hidden", this.$.browser && this.$.browser.name]); },
		browserShown() { calls.push(["shown", this.$.browser && this.$.browser.name]); },
		applicationRelaunchHandler() {},
		pageTitleChanged() {},
		create() {},
		isAtlasHome: () => false,
		log() {},
	};
	const enyo = {
		kind: () => {},
		BrowserApp: { prototype: proto },
		Control: {},
		keyboard: { setResizesWindow: () => calls.push(["keyboard"]) },
		clone: (o) => Object.assign({}, o),
		mixin: (a, b) => Object.assign(a, b),
		asyncMethod: () => {},
	};
	load(["engine/TabLayer.js"], { enyo });
	function view(name) {
		const v = { name, destroyed: false, url: "https://" + name + ".example/",
			$: { view: { setEngineActive(a) { v.active = a; } } } };
		v.destroy = () => { v.destroyed = true; };
		return v;
	}
	const self = Object.create(proto);
	const views = [view("browser"), view("browserTab1"), view("browserTab2"), view("browserTab3")];
	const pane = {
		view: views[0], lastView: null,
		getViewName() { return this.view && this.view.name; },
		getViewList: () => views,
		selectView(v) { this.lastView = this.view; this.view = v; },
		selectViewByName(n) { this.selectView(views.find((v) => v.name === n)); },
	};
	self.$ = { pane, browser: views[0], tabStrip: null };
	for (const v of views.slice(1)) { self.$[v.name] = v; }
	self.atlasTabs = views.map((v) => ({ name: v.name, view: v, title: "", url: "" }));
	self.atlasActive = 0;
	return { self, calls, views, pane };
}

{
	// Tab to tab: neither the outgoing nor the incoming tab is (de)activated by the
	// pane's onHide/onShow; atlasSelectIndex owns that.
	const { self, calls, pane, views } = tabApp();
	self.atlasSelectIndex(2);
	assert.strictEqual(pane.view, views[2]);
	assert.strictEqual(self.$.browser, views[2]);
	self.browserHidden();
	self.browserShown();
	assert.ok(!calls.some((c) => c[0] === "hidden" || c[0] === "shown"),
		"pane transition between tabs left alone: " + JSON.stringify(calls));
	assert.strictEqual(views[2].active, true);
	assert.strictEqual(views[0].active, false);
}
{
	// A tab to another of Atlas's views (start page, bookmarks): still paused.
	const { self, calls, pane } = tabApp();
	pane.selectView({ name: "startPage" });
	self.browserHidden();
	assert.deepStrictEqual(calls, [["hidden", "browser"]]);
	pane.selectView(self.$.browser);
	self.browserShown();
	assert.deepStrictEqual(calls[1], ["shown", "browser"]);
}
{
	// Closing a background tab keeps the page on screen.
	const { self, views } = tabApp();
	self.atlasSelectIndex(3);
	self.atlasCloseTab(null, 1);
	assert.strictEqual(views[1].destroyed, true);
	assert.strictEqual(self.atlasTabs.length, 3);
	assert.strictEqual(self.atlasTabs[self.atlasActive].view, views[3], "still on the same page");
	assert.strictEqual(self.$.browser, views[3]);
}
{
	// Closing the active tab: the next one is selected, and only then is the closed
	// one destroyed, so $.browser never names a destroyed view.
	const { self, views } = tabApp();
	self.atlasSelectIndex(1);
	let browserWhenDestroyed = null;
	views[1].destroy = () => { views[1].destroyed = true; browserWhenDestroyed = self.$.browser; };
	self.atlasCloseTab(null, 1);
	assert.strictEqual(views[1].destroyed, true);
	assert.strictEqual(browserWhenDestroyed, views[2]);
	assert.strictEqual(self.atlasTabs[self.atlasActive].view, views[2]);
}
{
	// Tab 0 never resolved through this.$ while another tab is active: still destroyed.
	const { self, views } = tabApp();
	self.atlasSelectIndex(2);
	delete self.atlasTabs[0].view;
	self.atlasCloseTab(null, 0);
	assert.strictEqual(views[0].destroyed, true, "the pane's own list finds it");
	assert.strictEqual(self.atlasTabs[self.atlasActive].view, views[2]);
}

// --- Browser.showingChanged on a destroyed view ---------------------------------
{
	const src = fs.readFileSync(path.join(__dirname, "..", "source", "Browser.js"), "utf8");
	const m = src.match(/showingChanged: function\(\) \{[\s\S]*?\n\t\},/);
	assert.ok(m, "Browser.showingChanged found");
	const fn = vm.runInNewContext("(function(){ return {" + m[0].replace(/,$/, "") + "}; })()").showingChanged;
	const destroyed = { showing: false, $: {}, inherited() {} };
	assert.doesNotThrow(() => fn.call(destroyed), "a destroyed tab hidden by the Pane does not throw");
	let blurred = 0;
	const live = { showing: false, $: { actionbar: { forceBlur: () => blurred++ } }, inherited() {} };
	fn.call(live);
	assert.strictEqual(blurred, 1);
}

console.log("tab-stability: ok");
