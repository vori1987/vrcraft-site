/************************************************************
 * VR Craft — website backend (Google Apps Script)
 * Bound to the Google Sheet that holds the site data.
 *
 * SECURITY MODEL (read this before changing anything):
 *  - PUBLIC tabs (Settings, Prices, ZIPs, Reviews, Gallery) are the ONLY
 *    data the public web endpoint (doGet) ever returns.
 *  - PRIVATE tabs (Leads, Jobs) hold customer personal data. No code path
 *    in this script returns them to the web. The estimate form can only
 *    APPEND a row to Leads — reading them back through the site is
 *    impossible by design. View them only inside this Google Sheet.
 *  - Every admin action requires the admin password. The password itself
 *    is NEVER stored: only a salted SHA-256 hash lives in Script
 *    Properties (server side). After 5 wrong attempts the admin locks
 *    for 15 minutes.
 *  - Customer photos from the estimate form are saved to a PRIVATE Drive
 *    folder (never shared). Gallery photos uploaded in the admin are
 *    shared "anyone with the link" — they are meant to be public.
 ************************************************************/

var TABS = {
  settings: 'Settings',
  prices:   'Prices',
  zips:     'ZIPs',
  reviews:  'Reviews',
  gallery:  'Gallery',
  leads:    'Leads',   // PRIVATE — never returned to the web
  jobs:     'Jobs'     // PRIVATE — never returned to the web
};

var HEADERS = {
  Settings: ['Key', 'Value'],
  Prices:   ['Category', 'Item', 'Price', 'Note', 'Badge'],
  ZIPs:     ['ZIP', 'City'],
  Reviews:  ['Name', 'Area', 'Service', 'Stars', 'Text'],
  Gallery:  ['Category', 'Title', 'Place', 'Before', 'After', 'Image', 'Show'],
  Leads:    ['Timestamp', 'Status', 'Name', 'Phone', 'Email', 'ZIP', 'Service',
             'Details', 'Timing', 'Work height', 'Haul away', 'Contact by', 'Photos', 'Page'],
  Jobs:     ['Date', 'Client', 'Phone', 'Service', 'ZIP', 'Amount', 'Source', 'Status', 'Notes']
};

// Order used when writing the Settings tab (matches admin.html labels).
var SETTING_KEYS = ['phone', 'email', 'hours', 'zelle', 'venmo', 'deposit', 'check_name',
  'apple_pay_link', 'deposit_policy', 'min_charge', 'min_charge_text', 'guarantee_days',
  'cancel_notice', 'cancel_fee', 'referral_amount', 'google_review_link',
  'google_reviews_page', 'price_note'];

var LEAD_FIELDS = ['Name', 'Phone', 'email', 'ZIP', 'Service', 'Details',
                   'Timing', 'Work_height', 'Haul_away', 'Contact_by'];

var GALLERY_FOLDER = 'VR Craft — gallery (public)';
var LEADS_FOLDER   = 'VR Craft — lead photos (PRIVATE)';
var MAX_FAILS = 5;
var LOCK_MS = 15 * 60 * 1000;

// Seed data = the site's current built-in data. Written by SETUP_1 only
// into EMPTY tabs, so re-running setup never overwrites your edits.
var SEED = {"settings":{"phone":"(512) 744-7003","email":"YOUR_EMAIL@example.com","hours":"Mon–Sat 8am–6pm","zelle":"YOUR_ZELLE_PHONE_OR_EMAIL","venmo":"your-venmo-username","deposit":"$50","check_name":"Volodymyr Riabokon","apple_pay_link":"","deposit_policy":"A $50 deposit books your date — for any job, big or small — and is credited in full toward your final invoice.","min_charge":"$120","min_charge_text":"minimum service call — includes the first 2 hours of labor. Bundle small jobs into one visit and save.","google_review_link":"","google_reviews_page":"","guarantee_days":"30","cancel_notice":"24 hours","cancel_fee":"$50","referral_amount":"$25","price_note":"Prices are starting estimates for labor in our service area. Materials are extra unless noted. Final price is confirmed in writing before work starts."},"prices":[["TV Mounting","TV mounting — standard","from $99","Your mount · drywall · TV up to 64\" · wires visible","base"],["TV Mounting","TV up to 64\"","included","","Size"],["TV Mounting","TV 65\"–85\"","+$30","","Size"],["TV Mounting","TV 86\" and larger","+$70","2-person lift","Size"],["TV Mounting","Drywall / wood studs","included","","Wall"],["TV Mounting","Tile, brick or stone wall","+$60","special anchors & drill bits","Wall"],["TV Mounting","Above fireplace","+$50","","Wall"],["TV Mounting","Fixed or tilting mount","included","","Mount"],["TV Mounting","Full-motion (swivel) mount","+$30","","Mount"],["TV Mounting","Wires visible","included","","Cables"],["TV Mounting","Wires in a cord cover (paintable channel)","+$40","","Cables"],["TV Mounting","Wires hidden inside the wall","+$129","in-wall power kit included","Cables"],["TV Mounting","Soundbar mounting","+$40","","Extra"],["TV Mounting","Remove old TV mount","+$25","holes patched","Extra"],["TV Mounting","Floating shelf for devices","+$45","","Extra"],["Drywall Repair","Small patch (up to 6\")","from $129","texture matched",""],["Drywall Repair","Medium patch (up to 16\")","from $189","texture matched",""],["Drywall Repair","Large patch (up to 36\")","from $289","texture matched",""],["Drywall Repair","Ceiling patch","+$40","per patch",""],["Drywall Repair","Paint over the patch","+$40","your paint",""],["Drywall Repair","Nail pops & small cracks","from $99","up to 5 spots",""],["Ceiling Fans & Lights","Replace light or fan with a ceiling fan","from $129","existing fan-rated box · assembly included",""],["Ceiling Fans & Lights","High ceiling (over 10 ft)","+$50","",""],["Ceiling Fans & Lights","Light fixture swap","from $89","",""],["Ceiling Fans & Lights","Video doorbell install","from $89","on existing doorbell wiring",""],["Ceiling Fans & Lights","Smart thermostat install","from $99","replaces existing thermostat",""],["Ceiling Fans & Lights","Smart home installs (no license required)","from $79","video doorbells · smart locks · thermostats — battery or existing wiring; no new circuits or panel work",""],["Peel & Stick Tile","Peel & stick backsplash","from $9 / sq ft","minimum $199",""],["Peel & Stick Tile","Peel & stick vinyl floor tiles","from $3 / sq ft","minimum $249",""],["Peel & Stick Tile","Peel & stick wallpaper (accent wall)","from $3 / sq ft","minimum $199",""],["Fence & Deck","Fence picket replacement","from $12 / picket","service minimum applies",""],["Fence & Deck","Fence rail (2×4) replacement","from $45 / rail","",""],["Fence & Deck","Fence post replacement","from $149 / post","set in concrete",""],["Fence & Deck","Gate repair / re-hang / new latch","from $119","",""],["Fence & Deck","Deck board replacement","from $15 / board","boards up to 12 ft",""],["Fence & Deck","Deck or stair railing repair","from $129","",""],["Fence & Deck","Deck / fence staining & sealing","from $1.25 / sq ft","minimum $299",""],["Fence & Deck","Pressure washing (deck, patio, fence)","from $149","",""],["Mailboxes & Exterior","Mailbox install with new post","from $149","post set in concrete · mailbox by you",""],["Mailboxes & Exterior","Replace mailbox on existing post","from $69","",""],["Mailboxes & Exterior","House numbers install","from $49","",""],["Mailboxes & Exterior","Gutter cleaning (1-story home)","from $129","",""],["Mailboxes & Exterior","Holiday lights hanging","from $199","your lights · take-down from $99",""],["Mailboxes & Exterior","Door weatherstripping / sweep","from $59","per door",""],["Mailboxes & Exterior","Window screen repair / rescreen","from $35 / screen","",""],["Hanging & Decor","Shelf, mirror or art — first item","$59","",""],["Hanging & Decor","Each additional item","+$20","same visit",""],["Hanging & Decor","Gallery wall (up to 6 frames)","from $129","",""],["Hanging & Decor","Curtain rod or blinds","$45","per window",""],["Hanging & Decor","Accent wall — board & batten / shiplap","from $399","per wall · materials extra",""],["Hanging & Decor","Closet shelving / organizer install","from $149","",""],["Kitchen & Bath Touch-ups","Cabinet knobs & pulls install","from $3 / piece","minimum $99",""],["Kitchen & Bath Touch-ups","Adjust or fix cabinet doors","from $79","",""],["Kitchen & Bath Touch-ups","Towel bars & bath accessories","from $69","up to 3 pieces",""],["Kitchen & Bath Touch-ups","Grab bar install","from $89","anchored into studs",""],["Kitchen & Bath Touch-ups","Recaulk tub or shower","from $149","",""],["Kitchen & Bath Touch-ups","Recaulk kitchen counter / backsplash","from $99","",""],["Kitchen & Bath Touch-ups","Dishwasher installation","from $139","built-in, under-counter",""],["Kitchen & Bath Touch-ups","Garbage disposal replacement","from $109","",""],["Furniture Assembly","Small item (nightstand, chair)","from $49","",""],["Furniture Assembly","Dresser, desk or bed","from $89","",""],["Furniture Assembly","IKEA PAX — first section (up to 100 cm wide, 201 cm high)","from $149","hinged doors included",""],["Furniture Assembly","PAX — each additional section","+$110","",""],["Furniture Assembly","PAX — tall frames (236 cm)","+$40","per section",""],["Furniture Assembly","PAX — sliding doors","+$70","per pair · two-person job",""],["Furniture Assembly","PAX — drawers & interior organizers","+$12","each",""],["Furniture Assembly","Outdoor furniture / grill / playset","from $99","playsets quoted by size",""],["Furniture Assembly","Multi-station home gym assembly","from $199","two-person crew · quoted from photos",""],["Doors & Trim","Fix a sticking door","from $79","",""],["Doors & Trim","Replace handle or deadbolt","from $49","per door · hardware by you",""],["Doors & Trim","Smart lock install","from $79","",""],["Doors & Trim","Baseboard / trim install","from $4 / ln ft","minimum $199",""],["Doors & Trim","Replace interior door (pre-hung)","from $229","door by you",""],["Safety & Childproofing","Baby gates install","from $59","per gate",""],["Safety & Childproofing","Cabinet locks & furniture anchors","from $99","up to 10 pieces",""],["Safety & Childproofing","Smoke / CO detector swap (battery)","from $29","per unit",""],["Haul-Away & Debris","Job debris removal","not offered","job debris is bagged & left on site — removal is the customer's responsibility",""],["Hourly & Visits","Service call (minimum)","$120","includes first 2 hours of labor",""],["Hourly & Visits","Each additional hour","$65 / hr","",""],["Hourly & Visits","Half day — 4 hours","$250","great for punch lists",""],["Hourly & Visits","Full day — 8 hours","$499","",""],["Hourly & Visits","Material pickup","at cost + $25","small items only · receipts provided",""],["Hourly & Visits","Outside our service area","+$25","trip fee",""],["Hourly & Visits","On-site estimate visit","$65","credited in full if you book within 30 days · photo estimates are free",""],["Hourly & Visits","Second pair of hands (helper)","+$60","covers the first 2 hours · then +$35 / hr",""]],"zips":[["78613","Cedar Park"],["78641","Leander"],["78681","Round Rock"],["78664","Round Rock"],["78665","Round Rock"],["78717","North Austin"],["78729","North Austin"],["78750","North Austin"],["78726","North Austin"],["78660","Pflugerville"],["78628","Georgetown"],["78626","Georgetown"]],"reviews":[],"gallery":[["Tile & Bath","Bathroom renovation — completed","","","","images/work-01.jpg",true],["Tile & Bath","Bathroom remodel — tub and shower tile, matte black fixtures","","","","images/work-02.jpg",true],["Tile & Bath","Bathroom renovation — vanity, mirror and tile","","","","images/work-03.jpg",true],["Tile & Bath","Tile flooring and interior finish work","","","","images/work-04.jpg",true],["Kitchen","Kitchen — range hood installation","","","","images/work-05.jpg",true],["Tile & Bath","Large-format tile installation","","","","images/work-06.jpg",true],["Tile & Bath","Bathroom waterproofing before tile — done right","","","","images/work-07.jpg",true],["Tile & Bath","Tile work around the tub","","","","images/work-08.jpg",true],["Tile & Bath","Tile detail — clean edges and tight joints","","","","images/work-09.jpg",true],["Tile & Bath","Custom tile work — concealed-frame enclosure","","","","images/work-10.jpg",true]]};

/* ============================ web endpoints ============================ */

function doGet() {
  return json_(publicData_());
}

function doPost(e) {
  try {
    var body = {};
    try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (ignore) { body = {}; }
    if (body.action && String(body.action).indexOf('admin_') === 0) return json_(admin_(body));
    return json_(lead_(body));
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

/* ============================ public data ============================== */

function publicData_() {
  var ss = ss_();
  return {
    ok: true,
    settings: readSettings_(ss),
    prices:   readRows_(ss, TABS.prices),
    zips:     readRows_(ss, TABS.zips),
    reviews:  readRows_(ss, TABS.reviews),
    gallery:  readRows_(ss, TABS.gallery).filter(function (r) {
      return !(r[6] === false || String(r[6]).toLowerCase() === 'false');
    })
  };
}

function readRows_(ss, tab) {
  var sh = ss.getSheetByName(tab);
  if (!sh || sh.getLastRow() < 2) return [];
  var values = sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues();
  return values.filter(function (r) {
    return r.some(function (c) { return c !== '' && c !== null; });
  }).map(function (r) {
    return r.map(function (c) { return c instanceof Date ? c.toISOString() : c; });
  });
}

function readSettings_(ss) {
  var out = {};
  readRows_(ss, TABS.settings).forEach(function (r) {
    if (r[0]) out[String(r[0])] = (r[1] === null || r[1] === undefined) ? '' : String(r[1]);
  });
  return out;
}

/* ============================ admin ==================================== */

function admin_(body) {
  var props = PropertiesService.getScriptProperties();
  var lockUntil = Number(props.getProperty('LOGIN_LOCK_UNTIL') || 0);
  if (lockUntil > Date.now()) {
    return { ok: false, error: 'Too many wrong passwords. Admin is locked for ~15 minutes.' };
  }
  if (!verifyPw_(body.pw)) {
    var fails = Number(props.getProperty('LOGIN_FAILS') || 0) + 1;
    if (fails >= MAX_FAILS) {
      props.setProperty('LOGIN_LOCK_UNTIL', String(Date.now() + LOCK_MS));
      props.setProperty('LOGIN_FAILS', '0');
      return { ok: false, error: 'Too many wrong passwords. Admin is locked for ~15 minutes.' };
    }
    props.setProperty('LOGIN_FAILS', String(fails));
    return { ok: false, error: 'Wrong password.' };
  }
  props.setProperty('LOGIN_FAILS', '0');

  var ss = ss_();
  switch (body.action) {
    case 'admin_login':
      return {
        ok: true,
        sheet: ss.getUrl(),
        settings: readSettings_(ss),
        prices:   readRows_(ss, TABS.prices),
        zips:     readRows_(ss, TABS.zips),
        reviews:  readRows_(ss, TABS.reviews),
        gallery:  readRows_(ss, TABS.gallery)
      };
    case 'admin_save':
      writeSettings_(ss, body.settings || {});
      writeRows_(ss, TABS.prices,  body.prices  || []);
      writeRows_(ss, TABS.zips,    body.zips    || []);
      writeRows_(ss, TABS.reviews, body.reviews || []);
      writeRows_(ss, TABS.gallery, body.gallery || []);
      return { ok: true };
    case 'admin_upload': {
      var file = saveImage_(body.name, body.type, body.data, true);
      return { ok: true, url: 'https://drive.google.com/thumbnail?id=' + file.getId() + '&sz=w1600' };
    }
    default:
      return { ok: false, error: 'Unknown action.' };
  }
}

function writeRows_(ss, tab, rows) {
  var sh = ensureTab_(ss, tab);
  var cols = HEADERS[tab].length;
  var last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, sh.getMaxColumns()).clearContent();
  if (rows.length) {
    var norm = rows.map(function (r) {
      var out = [];
      for (var i = 0; i < cols; i++) out.push(r[i] === undefined || r[i] === null ? '' : r[i]);
      return out;
    });
    sh.getRange(2, 1, norm.length, cols).setValues(norm);
  }
}

function writeSettings_(ss, obj) {
  var keys = SETTING_KEYS.slice();
  Object.keys(obj).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
  var rows = keys.filter(function (k) { return obj[k] !== undefined; })
                 .map(function (k) { return [k, String(obj[k])]; });
  writeRows_(ss, TABS.settings, rows);
}

/* ============================ leads (private) ========================== */

function lead_(body) {
  var ss = ss_();
  var sh = ensureTab_(ss, TABS.leads);

  var photoUrls = [];
  if (body.photos && body.photos.length) {
    body.photos.slice(0, 5).forEach(function (p) {
      if (p && p.data) {
        try { photoUrls.push(saveImage_(p.name, p.type, p.data, false).getUrl()); }
        catch (ignore) { /* a failed photo must not lose the lead */ }
      }
    });
  }

  var byField = {};
  LEAD_FIELDS.forEach(function (f) { byField[f] = body[f] || ''; });
  sh.appendRow([new Date(), 'New', byField.Name, byField.Phone, byField.email,
    byField.ZIP, byField.Service, byField.Details, byField.Timing,
    byField.Work_height, byField.Haul_away, byField.Contact_by,
    photoUrls.join('\n'), body.page || '']);

  // Notify the owner (best effort — a mail failure must not fail the lead).
  try {
    var owner = Session.getEffectiveUser().getEmail();
    if (owner) {
      MailApp.sendEmail(owner,
        'New estimate request — ' + (byField.Name || 'no name') + ' (' + (byField.Service || 'handyman') + ')',
        'A new estimate request arrived from the website.\n\n' +
        'Name: ' + byField.Name + '\nPhone: ' + byField.Phone + '\nEmail: ' + byField.email +
        '\nZIP: ' + byField.ZIP + '\nService: ' + byField.Service +
        '\nTiming: ' + byField.Timing + '\nContact by: ' + byField.Contact_by +
        '\n\nDetails:\n' + byField.Details +
        (photoUrls.length ? '\n\nPhotos (private links):\n' + photoUrls.join('\n') : '') +
        '\n\nThe full request is in the "Leads" tab of the VR Craft sheet.');
    }
  } catch (ignore) {}

  return { ok: true };
}

/* ============================ drive ==================================== */

function folder_(name, propKey) {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty(propKey);
  if (id) { try { return DriveApp.getFolderById(id); } catch (ignore) {} }
  var it = DriveApp.getFoldersByName(name);
  var folder = it.hasNext() ? it.next() : DriveApp.createFolder(name);
  props.setProperty(propKey, folder.getId());
  return folder;
}

function saveImage_(name, type, b64, sharePublic) {
  var blob = Utilities.newBlob(Utilities.base64Decode(b64), type || 'image/jpeg', name || 'photo.jpg');
  var folder = sharePublic ? folder_(GALLERY_FOLDER, 'GALLERY_FOLDER_ID')
                           : folder_(LEADS_FOLDER, 'LEADS_FOLDER_ID');
  var file = folder.createFile(blob);
  if (sharePublic) file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return file;
}

/* ============================ password ================================= */

function hashPw_(pw, salt) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    salt + '::' + pw, Utilities.Charset.UTF_8);
  return raw.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function verifyPw_(pw) {
  var props = PropertiesService.getScriptProperties();
  var salt = props.getProperty('ADMIN_SALT');
  var hash = props.getProperty('ADMIN_HASH');
  if (!salt || !hash) throw new Error('Admin password is not set yet. In the Sheet: menu "VR Craft" → "Set admin password".');
  return hashPw_(String(pw || ''), salt) === hash;
}

/* ============================ setup (run once) ========================= */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('VR Craft')
    .addItem('1) Create tabs & seed data', 'SETUP_1_createTabsAndSeed')
    .addItem('2) Set admin password', 'SETUP_2_setAdminPassword')
    .addToUi();
}

function ensureTab_(ss, tab) {
  var sh = ss.getSheetByName(tab);
  if (!sh) sh = ss.insertSheet(tab);
  var headers = HEADERS[tab];
  var first = sh.getRange(1, 1, 1, headers.length).getValues()[0];
  if (first.join('') === '') sh.getRange(1, 1, 1, headers.length).setValues([headers]);
  return sh;
}

function SETUP_1_createTabsAndSeed() {
  var ss = ss_();
  Object.keys(HEADERS).forEach(function (tab) { ensureTab_(ss, tab); });
  seedIfEmpty_(ss, TABS.settings, Object.keys(SEED.settings).map(function (k) { return [k, String(SEED.settings[k])]; }));
  seedIfEmpty_(ss, TABS.prices,  SEED.prices);
  seedIfEmpty_(ss, TABS.zips,    SEED.zips);
  seedIfEmpty_(ss, TABS.reviews, SEED.reviews);
  seedIfEmpty_(ss, TABS.gallery, SEED.gallery);
  Logger.log('VR Craft setup done: tabs created, public tabs seeded where empty. Leads & Jobs are empty and PRIVATE.');
}

function seedIfEmpty_(ss, tab, rows) {
  var sh = ensureTab_(ss, tab);
  if (sh.getLastRow() >= 2 || !rows.length) return;
  sh.getRange(2, 1, rows.length, HEADERS[tab].length).setValues(rows);
}

function SETUP_2_setAdminPassword() {
  var ui = SpreadsheetApp.getUi();
  var resp = ui.prompt('VR Craft admin',
    'Set the password for the website admin panel (admin.html). It is stored only as a salted hash — not in the sheet, not in the code.',
    ui.ButtonSet.OK_CANCEL);
  if (resp.getSelectedButton() !== ui.Button.OK) return;
  var pw = resp.getResponseText();
  if (!pw || pw.length < 8) { ui.alert('Password must be at least 8 characters. Nothing was saved.'); return; }
  var props = PropertiesService.getScriptProperties();
  var salt = Utilities.getUuid() + Utilities.getUuid();
  props.setProperty('ADMIN_SALT', salt);
  props.setProperty('ADMIN_HASH', hashPw_(pw, salt));
  props.setProperty('LOGIN_FAILS', '0');
  props.deleteProperty('LOGIN_LOCK_UNTIL');
  ui.alert('Admin password saved (as a hash). You can now deploy the web app and log in to admin.html.');
}
