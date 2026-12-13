/* Installing a site as a web app, and opening it as one, on the Chromium host.
 *
 * "Add to Launcher" (the app menu, and the tablet's share menu) asks the page what it says about
 * itself (ChromiumWebView.requestWebAppInfo): its web app manifest, if it links one, its icons and
 * its title. A site whose manifest asks for an app's window (display standalone, minimal-ui or
 * fullscreen) is offered as an app to install; any other page as a launcher shortcut, as before.
 *
 * Either way the result is a launch point of Atlas's own (SAM's addLaunchPoint), with the address in
 * params.target. Not params.url: with Atlas already running, browser_shell hands the page a relaunch's
 * target and nothing else of its params (neva/browser_shell/app/relaunch_event.cc), so a launch point
 * that kept its address anywhere else opened Atlas on whatever it was showing. Its icon has to be a file: SAM takes anything
 * that is not an absolute path as relative to Atlas's own folder (AppDescription::applyFolderPath),
 * a data: or https: URL included. So the icon is downloaded first, by the platform's download
 * manager, into ICON_DIR, and the launch point names that file. An app's launch point is
 *
 *     params = { target: "atlas-webapp:" + start URL, webApp: { id, scope, display, name } }
 *
 * and a launch with that opens the app's pages without Atlas's toolbars, in a tab of their own, which
 * a later launch brings back rather than opening another (Chromeless.js does the window). browser_shell
 * gives Atlas one window, so an app is a tab of Atlas's card, not a card of its own.
 *
 * A first launch brings all of params. A relaunch brings only the target, so the marker says "an
 * app's icon" and the rest is read back from SAM's own record of the launch point (listLaunchPoints):
 * SAM stays the one list of installed apps, and removing the icon removes the app.
 *
 * Loaded after TabLayer.js and Chromeless.js, and inert on the WPE host, where "Add to Launcher" keeps
 * its own path (BrowserApp.addToLauncher). */
if (window.__atlasChromium) {
(function () {
    var proto = enyo.BrowserApp.prototype;
    var DISPLAYS = { fullscreen: true, standalone: true, "minimal-ui": true, browser: true };
    var LAUNCH_POINT_SERVICE = "luna://com.webos.service.applicationmanager/";
    // The download manager writes under /media/internal only; a dot folder stays out of the Photos
    // and Files views. Should it ever fall back to its own folder, the name prefix still marks the
    // file as ours (see gotDownloadHistory below).
    var ICON_DIR = "/media/internal/.webapps/";
    var ICON_PREFIX = "atlas-webapp-";
    var ICON_TIMEOUT_MS = 20000;
    // In front of an app's start URL in its launch point's target (see the top of this file), the way
    // atlas-private: marks a private card's.
    var APP_MARKER = "atlas-webapp:";

    function isAppTarget(u) { return String(u || "").indexOf(APP_MARKER) === 0; }
    function unmark(u) { return isAppTarget(u) ? String(u).substring(APP_MARKER.length) : String(u || ""); }

    /* A stable file name per app (or page): the same app installed again reuses its icon's name. */
    function iconFileName(inKey, inUrl) {
        var h = 5381, k = String(inKey || "");
        for (var i = 0; i < k.length; i++) { h = ((h * 33) ^ k.charCodeAt(i)) >>> 0; }
        var m = /\.(png|jpe?g|webp|gif|ico|svg)(?:[?#]|$)/i.exec(String(inUrl || ""));
        return ICON_PREFIX + h.toString(16) + "." + (m ? m[1].toLowerCase() : "png");
    }

    // ---------------------------------------------------------------------------------------------
    // the manifest
    // ---------------------------------------------------------------------------------------------
    function parseUrl(inUrl, inBase) {
        try { return new URL(inUrl, inBase); } catch (e) { return null; }
    }
    function isWeb(u) { return !!u && (u.protocol === "https:" || u.protocol === "http:"); }
    function withoutHash(u) { var c = new URL(u.href); c.hash = ""; return c.href; }

    /* The icon to put on the launcher, chosen from the manifest (or the page's own links when there
     * is none). It runs IN THE PAGE as well (requestWebAppInfo sends its source there), so it must not
     * use anything from this file: it takes the page's report and returns an absolute URL or "".
     *
     * A raster icon for any purpose, the smallest one at least ICON_MIN px, else the largest. An SVG
     * only when nothing else is offered: the page cannot draw one into the launcher's PNG. */
    function pickIcon(info) {
        var ICON_MIN = 128;
        var list = [], i, base = (info && info.manifestUrl) || (info && info.url) || "";
        var abs = function (s, b) { try { return new URL(s, b).href; } catch (e) { return ""; } };
        var size = function (s) {
            var best = 0, parts = String(s || "").toLowerCase().split(/\s+/);
            for (var k = 0; k < parts.length; k++) {
                if (parts[k] === "any") { return 100000; }
                var m = /^(\d+)x(\d+)$/.exec(parts[k]);
                if (m) { best = Math.max(best, Math.min(+m[1], +m[2])); }
            }
            return best;
        };
        var m = info && info.manifest;
        var icons = (m && Object.prototype.toString.call(m.icons) === "[object Array]") ? m.icons : [];
        for (i = 0; i < icons.length; i++) {
            var ic = icons[i];
            if (!ic || typeof ic.src !== "string") { continue; }
            var purpose = String(ic.purpose || "any").toLowerCase().split(/\s+/);
            if (purpose.indexOf("any") < 0 && purpose.indexOf("maskable") < 0) { continue; }
            list.push({ src: abs(ic.src, base), size: size(ic.sizes), type: String(ic.type || ""),
                any: purpose.indexOf("any") >= 0 });
        }
        if (!list.length) {
            var links = (info && info.icons) || [];
            for (i = 0; i < links.length; i++) {
                var l = links[i];
                if (!l || !l.src) { continue; }
                var s = size(l.sizes);
                // apple-touch-icon is 180px when it says nothing, and made for a home screen.
                if (!s && /apple-touch-icon/i.test(l.rel || "")) { s = 180; }
                list.push({ src: l.src, size: s, type: String(l.type || ""), any: true });
            }
        }
        var svg = function (x) { return /svg/i.test(x.type) || /\.svg(\?|#|$)/i.test(x.src); };
        var best = null;
        for (i = 0; i < list.length; i++) {
            var c = list[i];
            if (!c.src) { continue; }
            if (!best) { best = c; continue; }
            if (svg(best) !== svg(c)) { if (svg(best)) { best = c; } continue; }
            if (best.any !== c.any) { if (c.any) { best = c; } continue; }
            var bOk = best.size >= ICON_MIN, cOk = c.size >= ICON_MIN;
            if (bOk !== cOk) { if (cOk) { best = c; } continue; }
            if (bOk ? (c.size < best.size) : (c.size > best.size)) { best = c; }
        }
        return best ? best.src : "";
    }

    /* The parts of the manifest Atlas uses, by the manifest spec's rules for each:
     *   start_url  resolved against the manifest; must be same-origin with the page, else the page;
     *   scope      resolved against the manifest; must contain start_url, else start_url's directory;
     *   display    the first known value of display_override, else display, else "browser";
     *   id         resolved against start_url's origin, else start_url;
     *   name       short_name first: the launcher's label has room for a word or two.
     * Returns null for a page that is no web app (no manifest, or one that says "browser"). */
    function appFromInfo(info, inPageUrl) {
        var m = info && info.manifest;
        var page = parseUrl(inPageUrl || (info && info.url) || "");
        if (!m || typeof m !== "object" || !isWeb(page)) { return null; }
        var base = (info && info.manifestUrl) || page.href;
        var start = typeof m.start_url === "string" ? parseUrl(m.start_url, base) : null;
        if (!isWeb(start) || start.origin !== page.origin) { start = page; }
        var scope = typeof m.scope === "string" ? parseUrl(m.scope, base) : null;
        if (scope) { scope.search = ""; scope.hash = ""; }
        if (!scope || scope.origin !== start.origin || start.pathname.indexOf(scope.pathname) !== 0) {
            scope = new URL(".", start);
        }
        var display = "browser";
        var over = Object.prototype.toString.call(m.display_override) === "[object Array]" ? m.display_override : [];
        for (var i = 0; i < over.length; i++) { if (DISPLAYS[over[i]]) { display = over[i]; break; } }
        if (i === over.length && DISPLAYS[m.display]) { display = m.display; }
        if (display === "browser") { return null; }
        var id = typeof m.id === "string" && m.id ? parseUrl(m.id, start.origin) : null;
        if (!id || id.origin !== start.origin) { id = start; }
        var name = String(m.short_name || m.name || (info && info.title) || page.host).replace(/\s+/g, " ").trim();
        return {
            id: withoutHash(id),
            startUrl: start.href,
            scope: scope.href,
            display: display,
            name: name.substring(0, 60)
        };
    }

    /* A webApp from launch params. Any app may launch Atlas with any params, so they are checked as
     * strictly as a manifest: an address shown without Atlas's toolbars must be one of the app's own. */
    function appFromParams(inParams) {
        var p = inParams && inParams.webApp;
        var url = parseUrl(unmark((inParams && (inParams.target || inParams.url)) || ""));
        if (!p || typeof p !== "object" || !isWeb(url)) { return null; }
        var scope = parseUrl(String(p.scope || ""));
        if (!scope) { return null; }            // another origin's scope fails inScope below
        var app = {
            id: String(p.id || url.href),
            startUrl: url.href,
            scope: scope.href,
            display: DISPLAYS[p.display] ? p.display : "standalone",
            name: String(p.name || "")
        };
        if (!window.AtlasChromeless || !window.AtlasChromeless.inScope(app, url.href)) { return null; }
        return app;
    }

    window.AtlasWebApps = { pickIcon: pickIcon, appFromInfo: appFromInfo, appFromParams: appFromParams,
        iconFileName: iconFileName, ICON_DIR: ICON_DIR, APP_MARKER: APP_MARKER };

    // ---------------------------------------------------------------------------------------------
    // installing
    // ---------------------------------------------------------------------------------------------
    proto.kindComponents.push({
        name: "launchPointService", kind: enyo.PalmService, service: LAUNCH_POINT_SERVICE,
        method: "addLaunchPoint", onSuccess: "atlasLaunchPointAdded", onFailure: "atlasLaunchPointFailed"
    }, {
        name: "launchPointsService", kind: enyo.PalmService, service: LAUNCH_POINT_SERVICE,
        method: "listLaunchPoints", onSuccess: "atlasGotLaunchPoints", onFailure: "atlasGotLaunchPoints"
    }, {
        name: "webAppIconService", kind: enyo.PalmService, service: window.ATLAS_DOWNLOAD_SERVICE,
        method: "download", subscribe: true, onSuccess: "atlasIconStatus", onFailure: "atlasIconFailed"
    });
    for (var i = 0; i < proto.kindComponents.length; i++) {
        var kc = proto.kindComponents[i];
        if (kc && kc.kind === "AppMenu" && kc.components) {
            // Phones have no share menu to reach "Add to Launcher" from, so it is in the app menu too.
            var at = kc.components.length;
            for (var j = 0; j < kc.components.length; j++) {
                if (kc.components[j].name === "privateCardItem") { at = j; break; }
            }
            kc.components.splice(at, 0, { name: "addToLauncherItem", caption: $L("Add to Launcher"), onclick: "addToLauncherMenuClick" });
            break;
        }
    }
    var origToggle = proto.toggleAppMenuItems;
    proto.toggleAppMenuItems = function () {
        var r = origToggle.apply(this, arguments);
        if (this.$.addToLauncherItem) {
            var b = this.isBrowserShowing() && this.$.browser;
            this.$.addToLauncherItem.setDisabled(!(b && /^https?:/i.test(b.url || "")));
        }
        return r;
    };
    proto.addToLauncherMenuClick = function () {
        if (!this._menuArmed) { return; }   // AppMenu double-fire: two dialogs
        this._menuArmed = false;
        this.showAddtoLauncherDialog();
    };

    /* Replaces BrowserApp's: the dialog waits for the page's answer (at most
     * ChromiumWebView.WEBAPP_TIMEOUT_MS) so that it opens with the app's name and icon in it. */
    proto.showAddtoLauncherDialog = function () {
        var b = this.$.browser, self = this;
        var wv = b && b.$ && b.$.view;
        if (!b || !wv) { return; }
        // The engine's word for where the page is, not the page's own (it reports its manifest).
        var pageUrl = wv.committedUrl || b.url || "";
        if (this._atlasAsking) { return; }
        this._atlasAsking = true;
        var open = function (info) {
            self._atlasAsking = false;
            if (self.destroyed) { return; }
            var app = appFromInfo(info, pageUrl);
            var favicon = b.createPageImages().iconFile64 || "";
            // The dialog shows the picture the page drew; the launcher gets the file it came from.
            var icon = (info && (info.iconData || info.iconSrc)) || favicon;
            self._atlasPendingApp = app;
            self._atlasPendingIcon = (info && info.iconSrc) || favicon;
            var d = self.$.bookmarkDialog;
            d.setTitle(app ? app.name : ((info && info.title) || b.title || ""));
            d.setUrl(app ? app.startUrl : (b.url || pageUrl));
            d.setIcons({ thumbnailFile: icon, iconFile32: icon, iconFile64: icon });
            d.setAcceptCaption(app ? $L("Install") : $L("Add to Launcher"));
            d.acceptAction = "atlasAddLaunchPoint";
            d.openAtCenter();
        };
        if (wv.requestWebAppInfo) { wv.requestWebAppInfo(pickIcon, open); }
        else { open(null); }
    };

    function unescapeHtml(s) {
        // BookmarkDialog escapes what it hands back; a launcher label is plain text.
        return String(s || "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"")
            .replace(/&#39;/g, "'").replace(/&amp;/g, "&");
    }

    proto.atlasAddLaunchPoint = function (inTitle, inUrl) {         // (BookmarkDialog also passes its icons: unused, see _atlasPendingIcon)
        var title = unescapeHtml(inTitle).trim();
        var url = unescapeHtml(inUrl).trim();
        var app = this._atlasPendingApp;
        this._atlasPendingApp = null;
        var params = { target: url };
        // An address edited out of the app's scope is a shortcut, not the app.
        if (app && window.AtlasChromeless && window.AtlasChromeless.inScope(app, url)) {
            params.target = APP_MARKER + url;
            params.webApp = { id: app.id, scope: app.scope, display: app.display, name: title || app.name };
        }
        var iconUrl = this._atlasPendingIcon || "";
        this._atlasPendingIcon = "";
        var req = { id: enyo.fetchAppId(), title: title || url, params: params };
        this._atlasAddingTitle = req.title;
        if (!/^https?:\/\//i.test(iconUrl) || !this.$.webAppIconService) {
            this.$.launchPointService.call(req);        // nothing to fetch: SAM shows Atlas's icon
            return;
        }
        var self = this, ticket = {};
        this._atlasIconWait = { req: req, ticket: ticket };
        this.$.webAppIconService.call({
            target: iconUrl,
            targetDir: ICON_DIR,
            targetFilename: iconFileName(params.webApp ? params.webApp.id : url, iconUrl),
            subscribe: true
        });
        setTimeout(function () { self.atlasIconDone(ticket, ""); }, ICON_TIMEOUT_MS);
    };
    /* The icon download's progress. Only its end matters: a file, or none. */
    proto.atlasIconStatus = function (inSender, inResponse) {
        var w = this._atlasIconWait, r = inResponse || {};
        if (!w || !r.completed) { return; }
        var ok = !r.aborted && !r.interrupted && (r.completionStatusCode === undefined || r.completionStatusCode == 200);
        this.atlasIconDone(w.ticket, (ok && r.destPath && r.destFile) ? (r.destPath + r.destFile) : "");
    };
    proto.atlasIconFailed = function (inSender, inResponse) {
        enyo.warn("[Atlas] launcher icon download failed: " + enyo.json.stringify(inResponse || {}));
        if (this._atlasIconWait) { this.atlasIconDone(this._atlasIconWait.ticket, ""); }
    };
    proto.atlasIconDone = function (inTicket, inPath) {
        var w = this._atlasIconWait;
        if (!w || w.ticket !== inTicket) { return; }      // finished already (or a timeout after it)
        this._atlasIconWait = null;
        if (inPath && inPath.charAt(0) === "/") { w.req.icon = inPath; }
        this.$.launchPointService.call(w.req);
    };

    /* Launcher icons are no downloads of the user's: keep them out of the Downloads list. */
    var origHistory = proto.gotDownloadHistory;
    proto.gotDownloadHistory = function (inSender, inResponse) {
        var items = (inResponse && inResponse.items) || [], kept = [];
        for (var i = 0; i < items.length; i++) {
            var rec = null;
            try { rec = enyo.json.parse(items[i].recordString); } catch (e) {}
            if (rec && String(rec.destFile || "").indexOf(ICON_PREFIX) === 0) { continue; }
            kept.push(items[i]);
        }
        if (inResponse) { inResponse.items = kept; }
        return origHistory.apply(this, arguments);
    };
    /* The title is the answered call's own (enyo passes the request), not the last install's. */
    proto.atlasLaunchPointAdded = function (inSender, inResponse, inRequest) {
        var p = inRequest && inRequest.params;
        this.atlasLauncherBanner($L("Added to the launcher: ") + ((p && p.title) || this._atlasAddingTitle || ""));
    };
    proto.atlasLaunchPointFailed = function (inSender, inResponse) {
        enyo.warn("[Atlas] addLaunchPoint failed: " + enyo.json.stringify(inResponse || {}));
        this.atlasLauncherBanner($L("Could not add to the launcher"));
    };
    proto.atlasLauncherBanner = function (inMessage) {
        try { enyo.windows.addBannerMessage(inMessage, enyo.json.stringify({ dontLaunch: true })); } catch (e) {}
    };

    // ---------------------------------------------------------------------------------------------
    // opening an installed app
    // ---------------------------------------------------------------------------------------------
    /* The app's tab, if it has one open. */
    proto.atlasWebAppTabIndex = function (inApp) {
        var tabs = this.atlasTabs || [];
        for (var i = 0; i < tabs.length; i++) {
            if (tabs[i].webApp && tabs[i].webApp.id === inApp.id) { return i; }
        }
        return -1;
    };

    /* First launch: the first tab is the app's. BrowserApp.rendered loads the address itself. */
    var origRendered = proto.rendered;
    proto.rendered = function () {
        var p = window.PalmSystem ? enyo.windowParams : null;
        var app = appFromParams(p);
        if (app && this.atlasTabs && this.atlasTabs[0]) { this.atlasTabs[0].webApp = app; }
        // BrowserApp loads p.target || p.url; it must get the address, not the marker. An app whose
        // details did not come with it still opens, as a page.
        if (p && isAppTarget(p.target)) { p.target = unmark(p.target); }
        if (p && isAppTarget(p.url)) { p.url = unmark(p.url); }
        var r = origRendered.apply(this, arguments);
        if (app) { this.atlasApplyChromeless(); }
        return r;
    };

    /* Launched again (the icon tapped with Atlas running): the app's tab if it is open, left where
     * it was; else the empty tab on screen; else a new tab. */
    var origRelaunch = proto.applicationRelaunchHandler;
    proto.applicationRelaunchHandler = function () {
        var p = enyo.windowParams || {};
        var target = p.target || p.url || "";
        var app = appFromParams(p);
        if (!app && isAppTarget(target)) {
            // Only the target came (see the top of this file): ask SAM which app it is.
            this._atlasAppLookup = target;
            this.$.launchPointsService.call({});
            return true;
        }
        if (!app) { return origRelaunch.apply(this, arguments); }
        this.atlasOpenWebApp(app);
        return true;
    };
    /* SAM's answer: the launch point whose target this is. Without one (removed meanwhile, or SAM
     * would not say), the address still opens, as an ordinary page. */
    proto.atlasGotLaunchPoints = function (inSender, inResponse) {
        // With no lookup pending, target is null: nothing matches it and nothing opens.
        var target = this._atlasAppLookup;
        this._atlasAppLookup = null;
        var lps = (inResponse && inResponse.launchPoints) || [], app = null;
        var me = enyo.fetchAppId();
        for (var i = 0; i < lps.length && !app; i++) {
            var lp = lps[i];
            if (lp && lp.id === me && lp.params && lp.params.target === target) { app = appFromParams(lp.params); }
        }
        if (app) {
            this.atlasOpenWebApp(app);
            return;
        }
        var url = unmark(target);
        if (/^https?:/i.test(url)) { this.atlasOpenTab({ target: url }); }
    };
    proto.atlasOpenWebApp = function (app) {
        var index = this.atlasWebAppTabIndex(app);
        if (index >= 0) {
            var tab = this.atlasTabs[index];
            tab.webAppChrome = false;
            if (this.isBrowserShowing() && this.atlasActive === index) { this.atlasApplyChromeless(); }
            else { this.atlasSelectIndex(index); }
            var v = this.atlasView(tab);
            if (v && !v.url) { v.setUrl(app.startUrl); }
            return;
        }
        var active = this.atlasActiveTab(), view = this.atlasActiveView();
        if (active && view && !view.url && !(view.$ && view.$.view && /^private/.test(view.$.view.identifier || ""))) {
            active.webApp = app;
            active.webAppChrome = false;
            if (!this.isBrowserShowing()) { this.$.pane.selectViewByName("browser"); }
            view.setUrl(app.startUrl);
        } else {
            var t = this.atlasOpenTab({ target: app.startUrl });
            if (t) { t.webApp = app; }
        }
        this.atlasApplyChromeless();
    };
})();
}
