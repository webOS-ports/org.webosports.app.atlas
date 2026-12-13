// Desktop/mobile site, Full Screen and installed web apps on the Chromium host
// (source/engine/SiteView.js, Chromeless.js, WebApps.js, and their engine half in
// ChromiumWebView.js).
// Run with: node test/app-modes.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const DESKTOP_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";

// One sandbox per test group, with the app's files loaded in the order depends.js gives.
function load(files, extra) {
	const kinds = {};
	const appProto = {
		kindComponents: [
			{ kind: "AppMenu", components: [{ name: "findMenuItem" }, { name: "readerMenuItem" }, { name: "privateCardItem" }] },
		],
		toggleAppMenuItems() { this._menuArmed = true; },
		applyPreference(k, v) { (this.applied = this.applied || []).push([k, v]); },
		gotInitialBrowserPreferences() {},
		rendered() {},
		applicationRelaunchHandler() { this.origRelaunched = true; return true; },
		atlasSelectIndex(i) { this.atlasActive = i; },
		pageTitleChanged() {},
		browserShown() {},
		browserHidden() {},
		atlasCloseTab() {},
	};
	const prefsProto = {
		kindComponents: [{ kind: "Scroller", components: [{ className: "enyo-preferences-box", components: [{ kind: "RowGroup" }, { kind: "RowGroup" }] }] }],
		updatePreferences(p) { this.updated = Object.assign({}, p); },
		fireChange(k, t, v) { this.fired = [k, t, v]; },
	};
	const root = { className: "" };
	const sandbox = Object.assign({
		$L: (s) => s,
		URL: URL,
		console: console,
		setTimeout: () => 0,
		navigator: { userAgent: DESKTOP_UA },
		document: { documentElement: root },
		Preferences: function () {},
		enyo: {
			kind: (def) => { kinds[def.name] = def; },
			BrowserApp: function () {},
			log: () => {}, warn: () => {},
			json: { stringify: JSON.stringify },
			windows: { addBannerMessage: (m) => sandbox.banners.push(m) },
			fetchAppId: () => "org.webosports.app.atlas",
			Control: {},
		},
		banners: [],
		__atlasChromium: true,
	}, extra || {});
	sandbox.enyo.BrowserApp.prototype = appProto;
	sandbox.Preferences.prototype = prefsProto;
	sandbox.window = sandbox;
	vm.createContext(sandbox);
	for (const f of files) {
		vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "source", f), "utf8"), sandbox, { filename: f });
	}
	if (kinds["enyo.WebView"]) { sandbox.enyo.WebView = { prototype: kinds["enyo.WebView"] }; }
	return { kinds, sandbox, appProto, prefsProto, root };
}

const plain = (o) => JSON.parse(JSON.stringify(o));
let count = 0;
function test(name, fn) {
	const fail = (e) => { console.log("FAIL " + name + "\n     " + (e && e.stack || e)); process.exitCode = 1; };
	try {
		const r = fn();
		if (r && typeof r.then === "function") { r.then(() => { count++; }, fail); }
		else { count++; }
	} catch (e) { fail(e); }
}

// --- the engine: user agents and rebuilding the page -------------------------
function fakeEngine(env) {
	const made = [];
	function FakePageView(opts) {
		const pc = { handlers: {}, calls: [] };
		pc.on = (n, fn) => { pc.handlers[n] = fn; };
		for (const m of ["loadURL", "closeNow", "activate", "deactivate", "resumeDOM", "suspendDOM",
			"resumeMedia", "suspendMedia", "setEnableJavascript", "setAcceptCookies", "reload"]) {
			pc[m] = (...a) => pc.calls.push([m].concat(a));
		}
		this.opts = opts;
		this.pageContents = pc;
		this.visible = [];
		this.setVisible = (v) => this.visible.push(v);
		this.setBounds = () => {};
		made.push(this);
	}
	const shellLog = [];
	const env2 = Object.assign({
		PageView: FakePageView,
		shell: { shellWindow: { pageView: {
			addChildView: (v) => shellLog.push(["add", v]),
			removeChildView: (v) => shellLog.push(["remove", v]),
			bringToFront: (v) => shellLog.push(["front", v]),
		} } },
	}, env || {});
	const loaded = load(["engine/ChromiumWebView.js", "engine/SiteView.js"], env2);
	const def = loaded.kinds["enyo.WebView"];
	function view() {
		const v = Object.assign(Object.create(null), def, {
			showing: true, identifier: "", url: "",
			scheduleBoundsSync() {}, refreshNavState() {}, error() {}, installInputBridge() {},
			doPageTitleChanged() {},
		});
		return v;
	}
	return { made, shellLog, view, sandbox: loaded.sandbox, def };
}

test("user agents: mobile is Chrome for Android's, with the engine's version; desktop is the engine's own", () => {
	const { def } = fakeEngine();
	const v = Object.assign(Object.create(null), def);
	assert.strictEqual(v.userAgentFor("desktop"), "", "no override: the engine's desktop string and client hints");
	assert.strictEqual(v.userAgentFor(""), "");
	const ua = v.userAgentFor("mobile");
	assert.ok(/\(Linux; Android 10; K\)/.test(ua), ua);
	assert.ok(/Chrome\/158\.0\.0\.0 Mobile Safari\/537\.36$/.test(ua), ua);
});

test("user agents: an engine started with a mobile string needs the override the other way round", () => {
	const { def } = fakeEngine({ navigator: { userAgent: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Mobile Safari/537.36" } });
	const v = Object.assign(Object.create(null), def);
	assert.strictEqual(v.userAgentFor("mobile"), "");
	assert.ok(/X11; Linux x86_64.*Chrome\/151\.0\.0\.0 Safari/.test(v.userAgentFor("desktop")));
});

test("user agents: no Chromium version in the engine's string means no invented one", () => {
	const { def } = fakeEngine({ navigator: { userAgent: "Something/1.0" } });
	const v = Object.assign(Object.create(null), def);
	assert.strictEqual(v.userAgentFor("mobile"), "");
});

test("a phone's first page is made with the mobile user agent, a tablet's without an override", () => {
	for (const phone of [true, false]) {
		const e = fakeEngine({ __atlasPhone: phone });
		const v = e.view();
		v.setUrl("https://news.example/");          // before the view exists: pending
		v.createPageView();
		const params = e.made[0].opts["page-contents-params"];
		if (phone) { assert.ok(/Mobile Safari/.test(params["user-agent"]), "phone: mobile"); }
		else { assert.strictEqual(params["user-agent"], undefined, "tablet: the engine's own"); }
		assert.deepStrictEqual(e.made[0].pageContents.calls.filter((c) => c[0] === "loadURL"), [["loadURL", "https://news.example/"]]);
	}
});

test("switching site rebuilds the page with the other user agent and loads the page again", () => {
	const e = fakeEngine({ __atlasPhone: false });
	const v = e.view();
	v.createPageView();
	v.callBrowserAdapter("setEnableJavascript", [false]);
	v.callBrowserAdapter("setAcceptCookies", [true]);
	v.setUrl("https://news.example/a");
	v.committedUrl = "https://news.example/a";
	const first = e.made[0];
	assert.strictEqual(v.setViewMode("mobile"), true);
	assert.strictEqual(e.made.length, 2, "a new page view");
	assert.ok(first.pageContents.calls.some((c) => c[0] === "closeNow"), "the old one is closed");
	assert.ok(e.shellLog.some((l) => l[0] === "remove" && l[1] === first));
	const second = e.made[1];
	assert.ok(/Mobile Safari/.test(second.opts["page-contents-params"]["user-agent"]));
	assert.deepStrictEqual(second.pageContents.calls.filter((c) => c[0] === "loadURL"), [["loadURL", "https://news.example/a"]]);
	assert.ok(second.pageContents.calls.some((c) => c[0] === "setEnableJavascript" && c[1] === false),
		"the preferences the app set carry over");
	assert.ok(second.pageContents.calls.some((c) => c[0] === "setAcceptCookies" && c[1] === true));
	assert.ok(e.shellLog.some((l) => l[0] === "front" && l[1] === second), "the new page is the one on top");
	// Already that site: nothing to do.
	assert.strictEqual(v.setViewMode("mobile"), false);
	assert.strictEqual(e.made.length, 2);
});

test("a background tab's rebuilt page does not paint", () => {
	const e = fakeEngine({ __atlasPhone: false });
	const v = e.view();
	v.createPageView();
	v.setUrl("https://news.example/a");
	v._engineActive = false;
	v.setViewMode("mobile");
	assert.deepStrictEqual(e.made[1].visible, [false]);
	assert.ok(!e.shellLog.some((l) => l[0] === "front" && l[1] === e.made[1]));
});

test("a load of a site the user chose the other way for comes up in that site at once", () => {
	const e = fakeEngine({ __atlasPhone: false });
	e.sandbox.AtlasSiteView.setSites({ "m.example": "mobile" });
	const v = e.view();
	v.createPageView();
	v.setUrl("https://other.example/");
	assert.strictEqual(e.made.length, 1, "the default needs no rebuild");
	v.setUrl("https://www.m.example/x");
	assert.strictEqual(e.made.length, 2);
	assert.deepStrictEqual(e.made[1].pageContents.calls.filter((c) => c[0] === "loadURL"), [["loadURL", "https://www.m.example/x"]]);
	assert.ok(!e.made[0].pageContents.calls.some((c) => c[0] === "loadURL" && c[1] === "https://www.m.example/x"),
		"never loaded with the wrong user agent first");
});

test("a link followed into such a site is reloaded once with its user agent, not in a loop", () => {
	const e = fakeEngine({ __atlasPhone: false });
	e.sandbox.AtlasSiteView.setSites({ "m.example": "mobile" });
	const v = e.view();
	v.createPageView();
	v.setUrl("https://other.example/");
	v.onPageUrl({ href: "https://m.example/page", title: "t" });
	assert.strictEqual(e.made.length, 2, "rebuilt");
	// The engine says the new page is somewhere the mode does not match again (it was redirected
	// back): the same URL is not fixed a second time.
	v._uaMode = "";
	v.onPageUrl({ href: "https://m.example/page", title: "t" });
	assert.strictEqual(e.made.length, 2);
});

test("non-web pages keep the user agent their view has", () => {
	const e = fakeEngine({ __atlasPhone: true });
	const v = e.view();
	v.createPageView();
	v.setUrl("https://a.example/");
	v.setUrl("data:text/html,hi");
	assert.strictEqual(e.made.length, 1);
});

// --- the site policy ---------------------------------------------------------
test("SiteView: default by form factor, choices per site, exceptions only", () => {
	const { sandbox } = load(["engine/SiteView.js"], { __atlasPhone: true });
	const sv = sandbox.AtlasSiteView;
	assert.strictEqual(sv.modeFor("https://a.example/"), "mobile");
	assert.strictEqual(sv.modeFor("file:///x"), "");
	sv.setDefault("desktop");
	assert.strictEqual(sv.modeFor("https://a.example/"), "desktop");
	sv.setDefault("nonsense");
	assert.strictEqual(sv.defaultMode(), "mobile", "unknown means automatic");
	let sites = sv.choose("https://www.a.example/p", "desktop");
	assert.deepStrictEqual(JSON.parse(JSON.stringify(sites)), { "a.example": "desktop" });
	assert.strictEqual(sv.modeFor("http://a.example/other"), "desktop", "www and scheme do not matter");
	sites = sv.choose("https://a.example/", "mobile");
	assert.deepStrictEqual(JSON.parse(JSON.stringify(sites)), {}, "choosing the default forgets the site");
	sv.setSites({ "x.example": "desktop", "y.example": "tablet", "__proto__": "mobile" });
	assert.deepStrictEqual(Object.keys(JSON.parse(JSON.stringify(sv.choose("https://z.example/", "desktop")))).sort(),
		["x.example", "z.example"], "malformed entries are dropped");
});

test("SiteView: the menu item names the other site and stores the choice", () => {
	const { appProto } = load(["engine/SiteView.js"], { __atlasPhone: false });
	const menu = appProto.kindComponents[0].components.map((c) => c.name);
	assert.deepStrictEqual(menu, ["findMenuItem", "readerMenuItem", "siteViewItem", "privateCardItem"]);
	const item = { setDisabled(d) { this.disabled = d; }, setCaption(c) { this.caption = c; } };
	const switched = [];
	const app = Object.assign(Object.create(appProto), {
		$: { siteViewItem: item, browser: { url: "https://a.example/", $: { view: { setViewMode: (m) => switched.push(m) } } } },
		isBrowserShowing: () => true,
		preferenceChanged(s, k, t, v) { this.saved = [k, t, JSON.parse(JSON.stringify(v))]; this.applyPreference(k, v); },
	});
	app.toggleAppMenuItems();
	assert.strictEqual(item.caption, "Mobile Site", "a tablet shows the desktop site, so the item offers mobile");
	app.siteViewClick();
	app.siteViewClick();                     // the AppMenu's second fire
	assert.deepStrictEqual(switched, ["mobile"]);
	assert.deepStrictEqual(app.saved, ["siteViewModes", "Browser", { "a.example": "mobile" }]);
	app.toggleAppMenuItems();
	assert.strictEqual(item.caption, "Desktop Site");
	app.$.browser.url = "about:blank";
	app.toggleAppMenuItems();
	assert.strictEqual(item.disabled, true);
});

test("SiteView: preferences reach the policy, not the Browser, and missing records are created", () => {
	const { appProto, prefsProto, sandbox } = load(["engine/SiteView.js"], { __atlasPhone: false });
	const puts = [];
	const app = Object.assign(Object.create(appProto), {
		$: { browserPrefsService: { dbKind: "com.palm.browserpreferences:1", call: (p) => puts.push(p) } },
	});
	app.applyPreference("defaultViewMode", "mobile");
	app.applyPreference("siteViewModes", { "a.example": "desktop" });
	app.applyPreference("blockPopups", true);
	assert.deepStrictEqual(app.applied, [["blockPopups", true]]);
	assert.strictEqual(sandbox.AtlasSiteView.modeFor("https://b.example/"), "mobile");
	assert.strictEqual(sandbox.AtlasSiteView.modeFor("https://a.example/"), "desktop");
	app.gotInitialBrowserPreferences(null, { results: [{ key: "blockPopups", value: true }] });
	assert.deepStrictEqual(plain(puts.map((p) => p.objects.map((o) => o.key))), [["defaultViewMode", "siteViewModes"]]);
	puts.length = 0;
	app.gotInitialBrowserPreferences(null, { results: [{ key: "defaultViewMode" }, { key: "siteViewModes" }] });
	assert.deepStrictEqual(puts, []);
	// Preferences: a selector, fed by name without going through setState.
	const box = prefsProto.kindComponents[0].components[0].components;
	assert.strictEqual(box[1].components[0].name, "defaultViewMode");
	const sel = { setValue(v) { this.value = v; } };
	const p = Object.assign(Object.create(prefsProto), { $: { defaultViewMode: sel } });
	const prefs = { defaultViewMode: "desktop", blockPopups: true };
	p.updatePreferences(prefs);
	assert.strictEqual(sel.value, "desktop");
	assert.deepStrictEqual(p.updated, { blockPopups: true });
	assert.deepStrictEqual(prefs, { defaultViewMode: "desktop", blockPopups: true }, "the caller's object is left as it was");
});

// --- manifests ---------------------------------------------------------------
const webApps = load(["engine/Chromeless.js", "engine/WebApps.js"]);
const W = webApps.sandbox.AtlasWebApps;

test("manifest: start_url, scope, display, id and name by the spec's rules", () => {
	const info = {
		url: "https://app.example/inbox/today", title: "Inbox — Mail",
		manifestUrl: "https://app.example/static/manifest.json",
		manifest: { name: "Example Mail", short_name: "Mail", start_url: "/inbox/?src=pwa", scope: "/inbox/", display: "standalone" },
	};
	assert.deepStrictEqual(plain(W.appFromInfo(info, info.url)), {
		id: "https://app.example/inbox/?src=pwa", startUrl: "https://app.example/inbox/?src=pwa",
		scope: "https://app.example/inbox/", display: "standalone", name: "Mail",
	});
	// A start_url on another origin is ignored; a scope that does not contain the start is replaced.
	const evil = plain(info);
	evil.manifest.start_url = "https://evil.example/";
	evil.manifest.scope = "/elsewhere/";
	const a = W.appFromInfo(evil, info.url);
	assert.strictEqual(a.startUrl, info.url);
	assert.strictEqual(a.scope, "https://app.example/inbox/");
	// display_override wins; "browser" is no app; nothing at all is no app.
	const o = plain(info);
	o.manifest.display_override = ["window-controls-overlay", "fullscreen"];
	assert.strictEqual(W.appFromInfo(o, info.url).display, "fullscreen");
	const b = plain(info);
	b.manifest.display = "browser";
	assert.strictEqual(W.appFromInfo(b, info.url), null);
	assert.strictEqual(W.appFromInfo({ url: info.url, manifest: null }, info.url), null);
	assert.strictEqual(W.appFromInfo(info, "file:///x"), null);
	// id: resolved against the start's origin, kept on it.
	const i = plain(info);
	i.manifest.id = "mail";
	assert.strictEqual(W.appFromInfo(i, info.url).id, "https://app.example/mail");
});

test("manifest: the launcher icon is a raster one of at least 128px, else the biggest", () => {
	const base = { url: "https://app.example/", manifestUrl: "https://app.example/m/manifest.json" };
	const pick = (icons, links) => W.pickIcon(Object.assign({}, base, { manifest: icons ? { icons } : null, icons: links || [] }));
	assert.strictEqual(pick([
		{ src: "i48.png", sizes: "48x48" }, { src: "i512.png", sizes: "512x512" },
		{ src: "i192.png", sizes: "192x192" }, { src: "i144.png", sizes: "144x144", purpose: "monochrome" },
	]), "https://app.example/m/i192.png");
	assert.strictEqual(pick([{ src: "i48.png", sizes: "48x48" }, { src: "i96.png", sizes: "96x96" }]),
		"https://app.example/m/i96.png");
	assert.strictEqual(pick([{ src: "logo.svg", sizes: "any", type: "image/svg+xml" }, { src: "i64.png", sizes: "64x64" }]),
		"https://app.example/m/i64.png", "an SVG only when nothing else is offered");
	assert.strictEqual(pick([{ src: "mask.png", sizes: "192x192", purpose: "maskable" }, { src: "any.png", sizes: "192x192" }]),
		"https://app.example/m/any.png");
	assert.strictEqual(pick(null, [
		{ src: "https://app.example/favicon.ico", sizes: "", rel: "icon" },
		{ src: "https://app.example/touch.png", sizes: "", rel: "apple-touch-icon" },
	]), "https://app.example/touch.png", "no manifest: the page's home-screen icon");
	assert.strictEqual(pick(null, []), "");
});

test("manifest: the icon picker runs in the page on its own", () => {
	// requestWebAppInfo sends its source to the page: it must not reach for anything outside itself.
	const page = vm.createContext({ URL: URL, Object: Object, String: String, Math: Math });
	const fn = vm.runInContext("(" + String(W.pickIcon) + ")", page);
	assert.strictEqual(fn({ url: "https://a.example/", manifest: { icons: [{ src: "/x.png", sizes: "192x192" }] } }),
		"https://a.example/x.png");
});

test("launch params: an app's window only for its own pages", () => {
	assert.deepStrictEqual(plain(W.appFromParams({ url: "https://app.example/inbox/", webApp: {
		id: "https://app.example/inbox/", scope: "https://app.example/inbox/", display: "standalone", name: "Mail" } })), {
		id: "https://app.example/inbox/", startUrl: "https://app.example/inbox/", scope: "https://app.example/inbox/",
		display: "standalone", name: "Mail",
	});
	assert.strictEqual(W.appFromParams({ url: "https://evil.example/", webApp: { scope: "https://app.example/" } }), null,
		"a scope on another origin");
	assert.strictEqual(W.appFromParams({ url: "https://app.example/other/", webApp: { scope: "https://app.example/inbox/" } }), null,
		"an address outside the scope");
	assert.strictEqual(W.appFromParams({ url: "javascript:alert(1)", webApp: { scope: "javascript:" } }), null);
	assert.strictEqual(W.appFromParams({ url: "https://app.example/" }), null, "a plain shortcut");
	assert.strictEqual(W.appFromParams({ url: "https://app.example/", webApp: { scope: "https://app.example/", display: "bogus" } }).display,
		"standalone");
});

test("scope: same origin, path prefix", () => {
	const inScope = webApps.sandbox.AtlasChromeless.inScope;
	const app = { scope: "https://app.example/inbox/" };
	assert.ok(inScope(app, "https://app.example/inbox/"));
	assert.ok(inScope(app, "https://APP.example/inbox/x?y#z"));
	assert.ok(!inScope(app, "https://app.example/inboxes"));
	assert.ok(!inScope(app, "http://app.example/inbox/"));
	assert.ok(!inScope(app, "https://app.example.evil/inbox/"));
	assert.ok(inScope(app, ""), "nothing committed yet");
});

// --- presentation -----------------------------------------------------------
function chromelessApp(opts) {
	const L = load(["engine/Chromeless.js", "engine/WebApps.js"], opts && opts.env);
	const views = [];
	const tabs = (opts && opts.tabs || [{}]).map((t, i) => {
		const wv = { _bounds: "x", syncs: 0, scheduleBoundsSync() { this.syncs++; } };
		const v = { url: t.url || "", $: { view: wv }, setUrl(u) { this.url = u; } };
		views.push(v);
		return Object.assign({ name: "browserTab" + i, view: v }, t.tab || {});
	});
	let paneView = "browser";
	const app = Object.assign(Object.create(L.appProto), {
		atlasTabs: tabs, atlasActive: 0,
		$: { pane: { selectViewByName(n) { paneView = n; } }, fullscreenItem: null },
		isBrowserShowing: () => paneView === "browser",
		atlasActiveView() { return this.atlasTabs[this.atlasActive].view; },
		atlasView: (t) => t.view,
		atlasOpenTab(p) { const v = { url: p.target, $: { view: {} } }; const t = { name: "n", view: v }; this.atlasTabs.push(t); this.atlasActive = this.atlasTabs.length - 1; return t; },
	});
	return { L, app, views, setPane: (n) => { paneView = n; }, root: L.root };
}

test("Full Screen hides the toolbars for pages only, and pushes the page's bounds again", () => {
	const { app, root, views, setPane } = chromelessApp({ tabs: [{ url: "https://a.example/" }] });
	app.atlasSetFullscreen(true);
	assert.strictEqual(root.className, "atlas-chromeless");
	assert.strictEqual(views[0].$.view._bounds, "");
	assert.ok(views[0].$.view.syncs > 0);
	setPane("startPage");
	app.browserHidden();
	assert.strictEqual(root.className, "", "the start page keeps its address bar");
	setPane("browser");
	app.browserShown();
	assert.strictEqual(root.className, "atlas-chromeless");
	app.atlasEdgePull(views[0].$.view);
	assert.strictEqual(root.className, "", "pulling the top edge down leaves Full Screen");
	assert.strictEqual(app.atlasUserFullscreen, false);
});

test("a web app's tab is chromeless within its scope only, and the edge pull shows the toolbars", () => {
	const app0 = { id: "https://app.example/", scope: "https://app.example/inbox/", display: "standalone" };
	const { app, root, views } = chromelessApp({ tabs: [
		{ url: "https://app.example/inbox/1", tab: { webApp: app0 } },
		{ url: "https://b.example/" },
	] });
	app.atlasApplyChromeless();
	assert.strictEqual(root.className, "atlas-chromeless");
	views[0].url = "https://login.other.example/";
	app.pageTitleChanged();
	assert.strictEqual(root.className, "", "another site: its address is shown");
	views[0].url = "https://app.example/inbox/2";
	app.pageTitleChanged();
	assert.strictEqual(root.className, "atlas-chromeless");
	app.atlasSelectIndex(1);
	assert.strictEqual(root.className, "", "an ordinary tab");
	app.atlasSelectIndex(0);
	assert.strictEqual(root.className, "atlas-chromeless");
	app.atlasEdgePull(views[1].$.view);
	assert.strictEqual(root.className, "atlas-chromeless", "a background tab's report is ignored");
	app.atlasEdgePull(views[0].$.view);
	assert.strictEqual(root.className, "");
	assert.strictEqual(app.atlasTabs[0].webAppChrome, true);
});

test("display fullscreen also takes the card, and gets it back after a video", () => {
	const calls = [];
	const env = { shell: { shellWindow: { setCardFullscreen: (on) => calls.push(on) } } };
	const app0 = { id: "g", scope: "https://game.example/", display: "fullscreen" };
	const { app, views } = chromelessApp({ env, tabs: [{ url: "https://game.example/play", tab: { webApp: app0 } }] });
	app.atlasApplyChromeless();
	app.atlasApplyChromeless();
	assert.deepStrictEqual(calls, [true], "once");
	views[0].$.view._fullscreen = true;           // a video went fullscreen and owns the card
	views[0].url = "https://elsewhere.example/";
	app.pageTitleChanged();
	assert.deepStrictEqual(calls, [true], "left alone during the video");
});

test("relaunch from an app's icon: its open tab comes back as it was, else a tab for it", () => {
	const app0 = { id: "https://app.example/inbox/", scope: "https://app.example/inbox/", display: "standalone" };
	const params = { url: "https://app.example/inbox/", webApp: { id: app0.id, scope: app0.scope, display: "standalone", name: "Mail" } };
	const { app, L } = chromelessApp({ tabs: [
		{ url: "https://b.example/" },
		{ url: "https://app.example/inbox/42", tab: { webApp: app0, webAppChrome: true } },
	] });
	L.sandbox.enyo.windowParams = params;
	assert.strictEqual(app.applicationRelaunchHandler(), true);
	assert.strictEqual(app.atlasActive, 1);
	assert.strictEqual(app.atlasTabs[1].view.url, "https://app.example/inbox/42", "not reloaded");
	assert.strictEqual(app.atlasTabs[1].webAppChrome, false, "the app's window again");
	assert.strictEqual(L.root.className, "atlas-chromeless");
	// Not open: a new tab, marked as the app's.
	const two = chromelessApp({ tabs: [{ url: "https://b.example/" }] });
	two.L.sandbox.enyo.windowParams = params;
	two.app.applicationRelaunchHandler();
	assert.strictEqual(two.app.atlasTabs.length, 2);
	assert.strictEqual(two.app.atlasTabs[1].webApp.id, app0.id);
	assert.strictEqual(two.app.atlasTabs[1].view.url, "https://app.example/inbox/");
	// Plain launches are not this file's.
	two.L.sandbox.enyo.windowParams = { url: "https://c.example/" };
	two.app.applicationRelaunchHandler();
	assert.strictEqual(two.app.origRelaunched, true);
});

test("Add to Launcher: an app is installed with its window, a page as a shortcut", () => {
	const { app, L } = chromelessApp({ tabs: [{ url: "https://app.example/inbox/1" }] });
	const calls = [];
	const dialog = {
		setTitle(t) { this.title = t; }, setUrl(u) { this.url = u; }, setIcons(i) { this.icons = i; },
		setAcceptCaption(c) { this.caption = c; }, openAtCenter() { this.opened = true; },
	};
	let answer = null;
	const wv = {
		committedUrl: "https://app.example/inbox/1",
		requestWebAppInfo(pick, cb) { assert.strictEqual(typeof pick, "function"); cb(answer); },
	};
	app.$.browser = { url: "https://app.example/inbox/1", title: "Inbox", $: { view: wv }, createPageImages: () => ({ iconFile64: "https://app.example/favicon.ico" }) };
	app.$.bookmarkDialog = dialog;
	app.$.launchPointService = { call: (p) => calls.push(JSON.parse(JSON.stringify(p))) };
	answer = { url: "https://app.example/inbox/1", title: "Inbox", manifestUrl: "https://app.example/manifest.json",
		manifest: { short_name: "Mail", start_url: "/inbox/", display: "standalone" }, iconData: "data:image/png;base64,AAAA" };
	app.showAddtoLauncherDialog();
	assert.strictEqual(dialog.caption, "Install");
	assert.strictEqual(dialog.title, "Mail");
	assert.strictEqual(dialog.url, "https://app.example/inbox/");
	assert.strictEqual(dialog.icons.iconFile64, "data:image/png;base64,AAAA");
	app.atlasAddLaunchPoint("Mail &amp; more", dialog.url, dialog.icons);
	assert.deepStrictEqual(calls[0], {
		id: "org.webosports.app.atlas", title: "Mail & more", icon: "data:image/png;base64,AAAA",
		params: { url: "https://app.example/inbox/", webApp: {
			id: "https://app.example/inbox/", scope: "https://app.example/inbox/", display: "standalone", name: "Mail & more" } },
	});
	// The address edited out of the app's scope: a shortcut.
	app.showAddtoLauncherDialog();
	app.atlasAddLaunchPoint("Mail", "https://other.example/", dialog.icons);
	assert.deepStrictEqual(calls[1].params, { url: "https://other.example/" });
	// No answer from the page (timeout): the page's own title and icon.
	answer = null;
	app.showAddtoLauncherDialog();
	assert.strictEqual(dialog.caption, "Add to Launcher");
	assert.strictEqual(dialog.title, "Inbox");
	assert.strictEqual(dialog.icons.iconFile64, "https://app.example/favicon.ico");
	app.atlasLaunchPointAdded();
	assert.deepStrictEqual(L.sandbox.banners, ["Added to the launcher: Mail"]);
});

// --- the page's answer ----------------------------------------------------
test("requestWebAppInfo: only the answer to this request counts, and silence ends in null", () => {
	const timers = [];
	const e = fakeEngine({ setTimeout: (fn) => { timers.push(fn); return timers.length; } });
	const v = e.view();
	v.createPageView();
	const got = [];
	const scripts = [];
	v.runScript = (js) => scripts.push(js);
	v.requestWebAppInfo(function pick() { return ""; }, (i) => got.push(i));
	assert.ok(/window\.__atlasPickIcon = function pick\(\)/.test(scripts[0]));
	const token = /__atlasWebApp\("(w\d+)"\)/.exec(scripts[0])[1];
	v.onWebAppInfo({ token: "stale", title: "x" });
	assert.deepStrictEqual(got, []);
	v.onWebAppInfo({ token: token, title: "ok" });
	assert.deepStrictEqual(got.map((g) => g && g.title), ["ok"]);
	timers.forEach((t) => t());
	assert.strictEqual(got.length, 1, "the timeout after an answer does nothing");
	v.requestWebAppInfo(null, (i) => got.push(i));
	timers.forEach((t) => t());
	assert.deepStrictEqual(got[1], null);
});

test("the page script: manifest and icon gathered in the page, posted back once", async () => {
	const e = fakeEngine();
	const v = e.view();
	// The bridge as the page runs it, against a fake page.
	let js = "";
	v.pageContents = { executeJavaScriptInMainFrame: (s) => { js = s; } };
	v.openInputChannel = () => {};
	e.def.installInputBridge.call(v);
	const posted = [];
	function ShellIpc() {}
	ShellIpc.prototype.post = (n, m) => posted.push([n, m]);
	const links = {
		'link[rel~="manifest"]': { getAttribute: () => "/manifest.json", crossOrigin: null },
		'meta[name="theme-color"]': { getAttribute: () => "#123456" },
	};
	const fetched = [];
	const page = {
		ShellIpc, URL, Promise, JSON, Math, String, Object,
		location: { href: "https://app.example/inbox/" },
		document: {
			title: "Inbox", baseURI: "https://app.example/inbox/",
			addEventListener() {}, getElementById: () => ({}), createElement: () => ({
				getContext: () => ({ drawImage() {} }), toDataURL: () => "data:image/png;base64,ICON",
			}),
			querySelector: (q) => links[q] || null,
			querySelectorAll: () => [{ getAttribute: (a) => (a === "href" ? "/favicon.ico" : ""), rel: "icon" }],
		},
		addEventListener() {},
		CSS: null,
		fetch: (u, o) => {
			fetched.push([u, o.credentials]);
			if (/manifest/.test(u)) { return Promise.resolve({ ok: true, json: () => Promise.resolve({ icons: [{ src: "/i192.png", sizes: "192x192" }] }) }); }
			return Promise.resolve({ ok: true, blob: () => Promise.resolve({}) });
		},
		createImageBitmap: () => Promise.resolve({ width: 192, height: 192 }),
	};
	page.window = page;
	vm.createContext(page);
	vm.runInContext(js, page);
	vm.runInContext("window.__atlasPickIcon = " + String(W.pickIcon) + "; window.__atlasWebApp('w7');", page);
	await new Promise((r) => setTimeout(r, 20));
	assert.deepStrictEqual(fetched, [["https://app.example/manifest.json", "omit"], ["https://app.example/i192.png", "same-origin"]]);
	const answers = posted.filter((p) => p[0] === "webapp");
	assert.strictEqual(answers.length, 1);
	const a = answers[0][1];
	assert.strictEqual(a.token, "w7");
	assert.strictEqual(a.manifestUrl, "https://app.example/manifest.json");
	assert.strictEqual(a.themeColor, "#123456");
	assert.strictEqual(a.iconSrc, "https://app.example/i192.png");
	assert.strictEqual(a.iconData, "data:image/png;base64,ICON");
	assert.deepStrictEqual(plain(a.icons), [{ src: "https://app.example/favicon.ico", sizes: "", type: "", rel: "icon" }]);
});

process.on("beforeExit", () => {
	if (!process.exitCode) { console.log("app-modes: all passed (" + count + ")"); }
});
