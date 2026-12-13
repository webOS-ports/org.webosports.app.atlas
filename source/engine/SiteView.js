/* Desktop or mobile site, on the Chromium host.
 *
 * Which site a page gets is decided by the user agent its page view was made with (see
 * ChromiumWebView.userAgentFor / setViewMode). This file is the policy around that:
 *
 *   - a default, from the Preferences ("Automatic" means the mobile site on a phone and the desktop
 *     site on a tablet, AtlasFormFactor's answer);
 *   - a choice per site, made with the app menu's "Desktop Site" / "Mobile Site" item and remembered,
 *     so the site comes up the same way next time, in any tab.
 *
 * Both are browser preferences (com.palm.browserpreferences): defaultViewMode ("auto" | "mobile" |
 * "desktop") and siteViewModes ({ host: "mobile" | "desktop" }), so they live in the same db8 kind as
 * the other toggles and need no kind of their own. siteViewModes is stored as JSON text, not as an
 * object: a preference is saved with db8's merge, which merges an object into the stored one key by
 * key and has no way to drop a key (MojDb::mergeInto), so a site set back to the default kept its old
 * choice. Text is replaced whole. An object stored before this is still read.
 *
 * The engine asks window.AtlasSiteView.modeFor(url) before every load. Loaded after BrowserApp.js
 * and Preferences.js, and inert on the WPE host, whose engine has no way to change its user agent. */
if (window.__atlasChromium) {
(function () {
    var MODES = { mobile: true, desktop: true };

    var state = { def: "auto", sites: {} };

    /* "www.example.com" and "example.com" are one site to a user. */
    function siteKey(inUrl) {
        var m = /^https?:\/\/([^\/?#:]+)/i.exec(String(inUrl || ""));
        return m ? m[1].toLowerCase().replace(/^www\./, "") : "";
    }
    function defaultMode() {
        if (MODES[state.def]) { return state.def; }
        return window.__atlasPhone ? "mobile" : "desktop";
    }

    var api = window.AtlasSiteView = {
        siteKey: siteKey,
        defaultMode: defaultMode,
        /* The site a URL should be shown as. Only web pages have one; anything else (data:, file:,
         * about:) keeps whatever its view already has, which is what "" tells the engine. */
        modeFor: function (inUrl) {
            var key = siteKey(inUrl);
            if (!key) { return ""; }
            var m = state.sites[key];
            return MODES[m] ? m : defaultMode();
        },
        /* The site's own choice, if the user made one ("" otherwise). */
        siteChoice: function (inUrl) {
            var m = state.sites[siteKey(inUrl)];
            return MODES[m] ? m : "";
        },
        setDefault: function (inMode) {
            state.def = (inMode === "mobile" || inMode === "desktop") ? inMode : "auto";
        },
        /* Replaced wholesale from the stored preference (JSON text, or an object as first stored); a
         * malformed value counts as none. */
        setSites: function (inSites) {
            var clean = {};
            if (typeof inSites === "string") {
                try { inSites = JSON.parse(inSites); } catch (e) { inSites = null; }
            }
            if (inSites && typeof inSites === "object") {
                for (var k in inSites) {
                    if (Object.prototype.hasOwnProperty.call(inSites, k) && MODES[inSites[k]]) { clean[k] = inSites[k]; }
                }
            }
            state.sites = clean;
        },
        /* Record a choice for the site of inUrl. Choosing what the default already gives forgets the
         * site instead, so the list holds only real exceptions and follows a later change of the
         * default. Returns the new map, for storing. */
        choose: function (inUrl, inMode) {
            var key = siteKey(inUrl);
            if (!key || !MODES[inMode]) { return null; }
            var next = {};
            for (var k in state.sites) { if (Object.prototype.hasOwnProperty.call(state.sites, k)) { next[k] = state.sites[k]; } }
            if (inMode === defaultMode()) { delete next[key]; }
            else { next[key] = inMode; }
            state.sites = next;
            return next;
        },
        other: function (inMode) { return inMode === "mobile" ? "desktop" : "mobile"; }
    };

    // ---------------------------------------------------------------------------------------------
    // BrowserApp: preferences, menu item
    // ---------------------------------------------------------------------------------------------
    var proto = enyo.BrowserApp.prototype;

    /* The two preferences reach applyPreference like every other one, which hands unknown keys to
     * the Browser. These belong here. */
    var origApply = proto.applyPreference;
    proto.applyPreference = function (inPreference, inValue) {
        if (inPreference === "defaultViewMode") {
            api.setDefault(inValue);
            var prefs = this.$ && this.$.preferences;
            if (prefs && prefs.setViewModeValue) { prefs.setViewModeValue(inValue || "auto"); }
            return;
        }
        if (inPreference === "siteViewModes") {
            api.setSites(inValue);
            return;
        }
        return origApply.apply(this, arguments);
    };

    /* The app menu entry names what it switches TO, as Chrome's "Desktop site" does. */
    function findAppMenu(list) {
        for (var i = 0; list && i < list.length; i++) {
            if (list[i] && list[i].kind === "AppMenu") { return list[i]; }
        }
        return null;
    }
    var menu = findAppMenu(proto.kindComponents);
    if (menu && menu.components) {
        // After Reading Mode: both are about how this page is shown.
        var at = 0;
        for (var i = 0; i < menu.components.length; i++) {
            if (menu.components[i].name === "readerMenuItem") { at = i + 1; break; }
        }
        menu.components.splice(at, 0, { name: "siteViewItem", caption: $L("Desktop Site"), onclick: "siteViewClick" });
    }

    var origToggle = proto.toggleAppMenuItems;
    proto.toggleAppMenuItems = function () {
        var r = origToggle.apply(this, arguments);
        var item = this.$.siteViewItem;
        if (item) {
            var b = this.isBrowserShowing() && this.$.browser;
            var url = (b && b.url) || "";
            var ok = !!siteKey(url);
            item.setDisabled(!ok);
            var showing = ok ? api.modeFor(url) : defaultMode();
            item.setCaption(showing === "mobile" ? $L("Desktop Site") : $L("Mobile Site"));
        }
        return r;
    };

    proto.siteViewClick = function () {
        if (!this._menuArmed) { return; }   // AppMenu double-fire: it would switch back again
        this._menuArmed = false;
        var b = this.isBrowserShowing() && this.$.browser;
        var url = (b && b.url) || "";
        if (!siteKey(url)) { return; }
        var mode = api.other(api.modeFor(url));
        var sites = api.choose(url, mode);
        if (!sites) { return; }
        this.preferenceChanged(this, "siteViewModes", "Browser", JSON.stringify(sites));
        var wv = b.$ && b.$.view;
        if (wv && wv.setViewMode) { wv.setViewMode(mode); }
    };

    /* Older installs have no record for either preference, and a preference is saved by merging into
     * its record (BrowserApp.preferenceChanged), so a missing one would never be stored. */
    var origInitial = proto.gotInitialBrowserPreferences;
    proto.gotInitialBrowserPreferences = function (inSender, inResponse) {
        var results = (inResponse && inResponse.results) || [];
        var have = {};
        for (var j = 0; j < results.length; j++) { have[results[j].key] = true; }
        var kind = this.$.browserPrefsService.dbKind, missing = [];
        if (!have.defaultViewMode) { missing.push({ _kind: kind, key: "defaultViewMode", value: "auto" }); }
        if (!have.siteViewModes) { missing.push({ _kind: kind, key: "siteViewModes", value: "{}" }); }
        if (missing.length && results.length) {
            // An existing profile: add ours, then let the original run its own migration.
            this.$.browserPrefsService.call({ objects: missing }, { method: "put" });
        }
        var r = origInitial.apply(this, arguments);
        if (missing.length && !results.length) {
            // A new profile: the original puts its defaults in; ours go in alongside.
            this.$.browserPrefsService.call({ objects: missing }, { method: "put" });
        }
        return r;
    };

    // ---------------------------------------------------------------------------------------------
    // Preferences: the default
    // ---------------------------------------------------------------------------------------------
    var prefsProto = window.Preferences && window.Preferences.prototype;
    var box = null;
    (function walk(list) {
        for (var i = 0; list && i < list.length && !box; i++) {
            if (list[i] && list[i].className === "enyo-preferences-box") { box = list[i]; return; }
            walk(list[i] && list[i].components);
        }
    })(prefsProto && prefsProto.kindComponents);
    if (box && box.components) {
        // After the search engine, before Content.
        box.components.splice(1, 0, {kind: "RowGroup", caption: $L("Show Sites As"), components: [
            {kind: "ListSelector", name: "defaultViewMode", value: "auto", onChange: "viewModeChange", items: [
                {caption: $L("Automatic"), value: "auto"},
                {caption: $L("Mobile Site"), value: "mobile"},
                {caption: $L("Desktop Site"), value: "desktop"}
            ]}
        ]});
        prefsProto.viewModeChange = function (inSender) {
            this.fireChange("defaultViewMode", "Browser", inSender.getValue());
        };
        prefsProto.setViewModeValue = function (inValue) {
            if (this.$.defaultViewMode) { this.$.defaultViewMode.setValue(inValue); }
        };
        /* updatePreferences gives every control with a preference's name setState(value); a
         * ListSelector has no state, so it is set here instead. */
        var origUpdate = prefsProto.updatePreferences;
        prefsProto.updatePreferences = function (inPreferences) {
            var p = inPreferences || {}, hold = p.defaultViewMode, had = Object.prototype.hasOwnProperty.call(p, "defaultViewMode");
            if (had) { delete p.defaultViewMode; }
            try { origUpdate.apply(this, arguments); }
            finally { if (had) { p.defaultViewMode = hold; } }
            if (had) { this.setViewModeValue(hold || "auto"); }
        };
    }
})();
}
