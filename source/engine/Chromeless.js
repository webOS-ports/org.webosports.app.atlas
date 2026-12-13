/* Full screen, and a web app's own window, on the Chromium host.
 *
 * Both are the same thing to the layout: the page on screen gets the whole card, without Atlas's
 * toolbars (the tablet's ActionBar and tab strip, the phone's URL row and bottom bar). One rule
 * decides it (atlasChromeless):
 *
 *   - Full Screen, from the app menu, is the user's and holds for every page until it is left;
 *   - a tab opened from an installed web app's launcher icon (WebApps.js) shows its pages in the
 *     app's own window as long as they are within the app's scope. A page outside it gets the
 *     toolbars back, so the address of a site the app sent the user to is never hidden.
 *
 * The toolbars are hidden by CSS (html.atlas-chromeless, css/app-modes.css) rather than by enyo's
 * showing, which TabLayer, the phone layer and video fullscreen each set for their own reasons.
 * The page view is a native view positioned from its placeholder, so once the layout has moved its
 * bounds are pushed again.
 *
 * With no toolbars there is nothing of Atlas's on screen to tap, so the way back is the app menu,
 * the system's own: "Atlas Web" in the status bar, as for any webOS app. Its Exit Full Screen leaves
 * Full Screen; in a web app's window it reads Show Toolbars and brings them back until the app is next
 * launched. A pull down from the page's top edge was tried first and dropped: on a phone the shell
 * takes a flick that starts that close to the status bar as its own (Units.gu(5), CardShell.qml) and
 * opened the system menu over the page each time.
 *
 * Loaded after TabLayer.js and before the phone layer, and inert on the WPE host. */
if (window.__atlasChromium) {
(function () {
    var CLASS = "atlas-chromeless";
    var proto = enyo.BrowserApp.prototype;

    function setRootClass(on) {
        var root = document.documentElement;
        if (!root) { return false; }
        var has = (" " + root.className + " ").indexOf(" " + CLASS + " ") >= 0;
        if (has === !!on) { return false; }
        if (on) { root.className = (root.className ? root.className + " " : "") + CLASS; }
        else { root.className = (" " + root.className + " ").replace(" " + CLASS + " ", " ").replace(/^\s+|\s+$/g, ""); }
        return true;
    }

    /* Is inUrl within a web app's scope? The manifest spec's test: same origin, and the path starts
     * with the scope's path. */
    function inScope(inApp, inUrl) {
        if (!inApp || !inApp.scope) { return false; }
        var u = String(inUrl || ""), s = String(inApp.scope);
        if (!u) { return true; }        // nothing committed yet: the app's own start page is coming
        var mu = /^([a-z][a-z0-9+.\-]*:\/\/[^\/?#]*)([^?#]*)/i.exec(u);
        var ms = /^([a-z][a-z0-9+.\-]*:\/\/[^\/?#]*)([^?#]*)/i.exec(s);
        if (!mu || !ms) { return false; }
        if (mu[1].toLowerCase() !== ms[1].toLowerCase()) { return false; }
        return (mu[2] || "/").indexOf(ms[2] || "/") === 0;
    }
    window.AtlasChromeless = { inScope: inScope };

    proto.atlasActiveTab = function () {
        return (this.atlasTabs || [])[this.atlasActive || 0] || null;
    };

    /* The rule. Returns { chromeless, cardFullscreen }. Only the page view is ever chromeless: the
     * start page, the preferences and the tab switcher keep their toolbars. */
    proto.atlasChromeless = function () {
        var none = { chromeless: false, cardFullscreen: false };
        if (!this.$ || !this.$.pane || !this.isBrowserShowing()) { return none; }
        if (this.atlasUserFullscreen) { return { chromeless: true, cardFullscreen: false }; }
        var tab = this.atlasActiveTab(), app = tab && tab.webApp;
        if (!app || tab.webAppChrome || app.display === "browser") { return none; }
        var view = this.atlasActiveView && this.atlasActiveView();
        var url = (view && view.url) || "";
        if (!inScope(app, url)) { return none; }
        return { chromeless: true, cardFullscreen: app.display === "fullscreen" };
    };

    function activeWebView(app) {
        var view = app.atlasActiveView && app.atlasActiveView();
        return (view && view.$) ? view.$.view : null;
    }

    /* Apply the rule. Cheap when nothing changed, so it is called from every place the answer can
     * change rather than from the few that usually do. */
    proto.atlasApplyChromeless = function () {
        var want = this.atlasChromeless();
        var wv = activeWebView(this);
        var moved = setRootClass(want.chromeless);
        // A web app that asked for "fullscreen" also gets the status bar's space, the way a
        // fullscreen video does. Video fullscreen owns the card while it lasts (setPageFullscreen).
        var videoFs = !!(wv && wv._fullscreen);
        if (!videoFs && want.cardFullscreen !== !!this._atlasCardFullscreen) {
            this._atlasCardFullscreen = want.cardFullscreen;
            var shellWin = window.shell && window.shell.shellWindow;
            try { if (shellWin && shellWin.setCardFullscreen) { shellWin.setCardFullscreen(want.cardFullscreen); } } catch (e) {}
            moved = true;
        }
        // The class change reflows the layout at once; the bounds sync retries over the next frames
        // until the placeholder has its new size.
        if (moved && wv && wv.scheduleBoundsSync) { wv._bounds = ""; wv.scheduleBoundsSync(); }
        return want;
    };

    proto.atlasSetFullscreen = function (on) {
        this.atlasUserFullscreen = !!on;
        this.atlasApplyChromeless();
    };

    /* The toolbars back: Full Screen left, or a web app's window showing them (see the top of
     * this file). */
    proto.atlasShowToolbars = function () {
        if (this.atlasUserFullscreen) {
            this.atlasSetFullscreen(false);
            return;
        }
        var tab = this.atlasActiveTab();
        if (tab && tab.webApp && this.atlasChromeless().chromeless) {
            tab.webAppChrome = true;
            this.atlasApplyChromeless();
        }
    };

    // ---------------------------------------------------------------------------------------------
    // the menu item
    // ---------------------------------------------------------------------------------------------
    for (var i = 0; i < proto.kindComponents.length; i++) {
        var kc = proto.kindComponents[i];
        if (kc && kc.kind === "AppMenu" && kc.components) {
            var at = kc.components.length;
            for (var j = 0; j < kc.components.length; j++) {
                if (kc.components[j].name === "siteViewItem" || kc.components[j].name === "readerMenuItem") { at = j + 1; }
            }
            kc.components.splice(at, 0, { name: "fullscreenItem", caption: $L("Full Screen"), onclick: "fullscreenClick" });
            break;
        }
    }
    var origToggle = proto.toggleAppMenuItems;
    proto.toggleAppMenuItems = function () {
        var r = origToggle.apply(this, arguments);
        var item = this.$.fullscreenItem;
        if (item) {
            var tab = this.atlasActiveTab();
            var appWindow = !this.atlasUserFullscreen && tab && tab.webApp && this.atlasChromeless().chromeless;
            item.setDisabled(!this.isBrowserShowing());
            // In a web app's window the toolbars come back the same way Full Screen is left.
            item.setCaption(this.atlasUserFullscreen ? $L("Exit Full Screen") :
                appWindow ? $L("Show Toolbars") : $L("Full Screen"));
        }
        return r;
    };
    proto.fullscreenClick = function () {
        if (!this._menuArmed) { return; }   // AppMenu double-fire: it would toggle straight back
        this._menuArmed = false;
        var tab = this.atlasActiveTab();
        if (!this.atlasUserFullscreen && tab && tab.webApp && this.atlasChromeless().chromeless) {
            this.atlasShowToolbars();
            return;
        }
        this.atlasSetFullscreen(!this.atlasUserFullscreen);
    };

    // ---------------------------------------------------------------------------------------------
    // everything that can change the answer
    // ---------------------------------------------------------------------------------------------
    /* The Pane calls onShow / onHide in the middle of its transition, so for those the answer is
     * checked again once it has finished. */
    function after(name, alsoLater) {
        var orig = proto[name];
        if (typeof orig !== "function") { return; }
        proto[name] = function () {
            var r = orig.apply(this, arguments);
            this.atlasApplyChromeless();
            if (alsoLater) {
                var self = this;
                setTimeout(function () { if (!self.destroyed) { self.atlasApplyChromeless(); } }, 0);
            }
            return r;
        };
    }
    after("atlasSelectIndex");           // another tab
    after("pageTitleChanged");           // another page: in or out of a web app's scope
    after("browserShown", true);         // back to the page from the start page, preferences, switcher
    after("browserHidden", true);        // away from it
    after("atlasCloseTab");

    /* Leaving a fullscreen video hands the card back (setCardFullscreen(false)); a web app that
     * wants the whole card gets it again. */
    var wvProto = enyo.WebView && enyo.WebView.prototype;
    if (wvProto && wvProto.setPageFullscreen) {
        var origPageFs = wvProto.setPageFullscreen;
        wvProto.setPageFullscreen = function (on) {
            var r = origPageFs.apply(this, arguments);
            var app = window.__atlasApp;
            if (!on && app && app.atlasApplyChromeless) {
                app._atlasCardFullscreen = false;     // the card is back to normal now
                app.atlasApplyChromeless();
            }
            return r;
        };
    }
})();
}
