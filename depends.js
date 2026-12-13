//   Copyright 2012 Hewlett-Packard Development Company, L.P.
//
//   Licensed under the Apache License, Version 2.0 (the "License");
//   you may not use this file except in compliance with the License.
//   You may obtain a copy of the License at
//
//       http://www.apache.org/licenses/LICENSE-2.0
//
//   Unless required by applicable law or agreed to in writing, software
//   distributed under the License is distributed on an "AS IS" BASIS,
//   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//   See the License for the specific language governing permissions and
//   limitations under the License.

enyo.depends(
	"source/AtlasEngineOverride.js",
	"source/engine/ChromiumWebView.js",
	"source/engine/ChromiumOverlay.js",
	"source/engine/ChromiumPlayback.js",
	"css/chromium-tabs.css",
	"css/app-modes.css",
	"$enyo-lib/printdialog/",
	"css/browser.css",
	"css/phone.css",
	"source/ActionBar.js",
	"source/phone/PhoneTap.js",
	"source/phone/PhoneActionBar.js",
	"source/phone/PhoneBottomBar.js",
	"source/phone/PhoneTabSwitcher.js",
	"source/URLSearch.js",
	"source/AddressInput.js",
	"source/FindBar.js",
	"source/StartPage.js",
	"source/Preferences.js",
	"source/AutoInsertTool.js",
	"source/LoginSelect.js",
	"source/LoginPicker.js",
	"source/PasswordList.js",
	"source/PasswordEditDialog.js",
	"source/AutofillList.js",
	"source/AutofillEditDialog.js",
	"source/LoginImporter.js",
	"source/LoginExporter.js",
	"source/LoadErrorView.js",
	"source/Browser.js",
	"source/BookmarkList.js",
	"source/CertificateDetail.js",
	"source/HistoryList.js",
	"source/MimeIcon.js",
	"source/DownloadList.js",
	"source/ProgressItem.js",
	"source/BrowserApp.js",
	"source/engine/TabLayer.js",
	// After TabLayer (they patch its tab handling) and before the phone layer, which loads last.
	"source/engine/SiteView.js",
	"source/engine/Chromeless.js",
	"source/engine/WebApps.js",
	"source/phone/PhoneLayer.js",
	"source/BrowserContextMenu.js",
	"source/ReaderView.js",
	"source/AcceptCancelPopup.js",
	"source/VerticalAcceptCancelPopup.js",
	"source/Updater.js",
	"source/BrowserPrompt.js",
	"source/BookmarkDialog.js",
    "source/ShareLinkDialog.js",
	"source/NoFocusButton.js",
	"source/clipboard.js",
	"source/util.js",
	"source/tld.js"
);
