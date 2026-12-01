/************************************************************
 * VR Craft — website backend (Google Apps Script)
 * Bound to the Google Sheet that holds the site data.
 *
 * SECURITY MODEL (read this before changing anything):
 *  - PUBLIC tabs (Settings, Prices, ZIPs, Reviews, Gallery) are the ONLY
 *    data the public web endpoint (doGet) ever returns.
 *  - PRIVATE tabs (Leads, Jobs, Clients) hold customer personal data. No code path
 *    in this script returns them to the web. The estimate form can only
 *    APPEND a row to Leads — reading them back through the site is
 *    impossible by design. View them only inside this Google Sheet.
 *    (The password-protected admin_stats action returns only counts and
 *    sums — never names, phones or notes. admin_client_check, also
 *    password-only, answers for ONE exact phone number.)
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
  jobs:     'Jobs',    // PRIVATE — never returned to the web
  clients:  'Clients'  // PRIVATE — never returned to the web
};

var HEADERS = {
  Settings: ['Key', 'Value'],
  Prices:   ['Category', 'Item', 'Price', 'Note', 'Badge'],
  ZIPs:     ['ZIP', 'City'],
  Reviews:  ['Name', 'Area', 'Service', 'Stars', 'Text'],
  Gallery:  ['Category', 'Title', 'Place', 'Before', 'After', 'Image', 'Show'],
  Leads:    ['Timestamp', 'Status', 'Name', 'Phone', 'Email', 'ZIP', 'Service',
             'Details', 'Timing', 'Work height', 'Haul away', 'Contact by', 'Photos', 'Page'],
  Jobs:     ['Date', 'Client', 'Phone', 'Service', 'ZIP', 'Amount', 'Materials', 'Source', 'Status', 'Notes'],
  Clients:  ['Name', 'Phone', 'Tag', 'Notes', 'Jobs done', 'Total paid', 'Last job']
};

// CRM vocabularies — used for the dropdowns SETUP_3 puts into the Sheet and
// for the admin dashboard math. Keep the spelling EXACTLY as written here:
// the stats count rows by these strings.
var LEAD_STATUSES = ['New', 'Contacted', 'Estimate sent', 'Booked', 'Done', 'Lost', 'No response'];
var JOB_SOURCES   = ['Website', 'Thumbtack', 'Firm', 'Referral', 'Google', 'Other'];
var JOB_STATUSES  = ['Booked', 'Done', 'Paid', 'Cancelled'];
var CLIENT_TAGS   = ['Regular', 'VIP', 'Problem'];

// Order used when writing the Settings tab (matches admin.html labels).
var SETTING_KEYS = ['phone', 'email', 'hours', 'zelle', 'venmo', 'cashapp', 'deposit', 'check_name',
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
var SEED = {"settings":{"phone":"(512) 744-7003","email":"YOUR_EMAIL@example.com","hours":"Mon–Sat 8am–6pm","zelle":"YOUR_ZELLE_PHONE_OR_EMAIL","venmo":"your-venmo-username","cashapp":"VovaNin","deposit":"$50","check_name":"Volodymyr Riabokon","apple_pay_link":"","deposit_policy":"A $50 deposit books your date — for any job, big or small — and is credited in full toward your final invoice.","min_charge":"$120","min_charge_text":"minimum service call — includes the first 2 hours of labor. Bundle small jobs into one visit and save.","google_review_link":"","google_reviews_page":"","guarantee_days":"30","cancel_notice":"24 hours","cancel_fee":"$50","referral_amount":"$25","price_note":"Prices are starting estimates for labor in our service area. Materials are extra unless noted. Final price is confirmed in writing before work starts."},"prices":[["TV Mounting","TV mounting — standard","from $99","Your mount · drywall · TV up to 64\" · wires visible","base"],["TV Mounting","TV up to 64\"","included","","Size"],["TV Mounting","TV 65\"–85\"","+$30","","Size"],["TV Mounting","TV 86\" and larger","+$70","2-person lift","Size"],["TV Mounting","Drywall / wood studs","included","","Wall"],["TV Mounting","Tile, brick or stone wall","+$60","special anchors & drill bits","Wall"],["TV Mounting","Above fireplace","+$50","","Wall"],["TV Mounting","Fixed or tilting mount","included","","Mount"],["TV Mounting","Full-motion (swivel) mount","+$30","","Mount"],["TV Mounting","Wires visible","included","","Cables"],["TV Mounting","Wires in a cord cover (paintable channel)","+$40","","Cables"],["TV Mounting","Wires hidden inside the wall","+$129","in-wall power kit included","Cables"],["TV Mounting","Soundbar mounting","+$40","","Extra"],["TV Mounting","Remove old TV mount","+$25","holes patched","Extra"],["TV Mounting","Floating shelf for devices","+$45","","Extra"],["Drywall Repair","Small patch (up to 6\")","from $129","texture matched",""],["Drywall Repair","Medium patch (up to 16\")","from $189","texture matched",""],["Drywall Repair","Large patch (up to 36\")","from $289","texture matched",""],["Drywall Repair","Ceiling patch","+$40","per patch",""],["Drywall Repair","Paint over the patch","+$40","your paint",""],["Drywall Repair","Nail pops & small cracks","from $99","up to 5 spots",""],["Ceiling Fans & Lights","Replace light or fan with a ceiling fan","from $129","existing fan-rated box · assembly included",""],["Ceiling Fans & Lights","High ceiling (over 10 ft)","+$50","",""],["Ceiling Fans & Lights","Light fixture swap","from $89","",""],["Ceiling Fans & Lights","Video doorbell install","from $89","on existing doorbell wiring",""],["Ceiling Fans & Lights","Smart thermostat install","from $99","replaces existing thermostat",""],["Ceiling Fans & Lights","Smart home installs (no license required)","from $79","video doorbells · smart locks · thermostats — battery or existing wiring; no new circuits or panel work",""],["Peel & Stick Tile","Peel & stick backsplash","from $9 / sq ft","minimum $199",""],["Peel & Stick Tile","Peel & stick vinyl floor tiles","from $3 / sq ft","minimum $249",""],["Peel & Stick Tile","Peel & stick wallpaper (accent wall)","from $3 / sq ft","minimum $199",""],["Fence & Deck","Fence picket replacement","from $12 / picket","service minimum applies",""],["Fence & Deck","Fence rail (2×4) replacement","from $45 / rail","",""],["Fence & Deck","Fence post replacement","from $149 / post","set in concrete",""],["Fence & Deck","Gate repair / re-hang / new latch","from $119","",""],["Fence & Deck","Deck board replacement","from $15 / board","boards up to 12 ft",""],["Fence & Deck","Deck or stair railing repair","from $129","",""],["Fence & Deck","Deck / fence staining & sealing","from $1.25 / sq ft","minimum $299",""],["Fence & Deck","Pressure washing (deck, patio, fence)","from $149","",""],["Mailboxes & Exterior","Mailbox install with new post","from $149","post set in concrete · mailbox by you",""],["Mailboxes & Exterior","Replace mailbox on existing post","from $69","",""],["Mailboxes & Exterior","House numbers install","from $49","",""],["Mailboxes & Exterior","Gutter cleaning (1-story home)","from $129","",""],["Mailboxes & Exterior","Holiday lights hanging","from $199","your lights · take-down from $99",""],["Mailboxes & Exterior","Door weatherstripping / sweep","from $59","per door",""],["Mailboxes & Exterior","Window screen repair / rescreen","from $35 / screen","",""],["Hanging & Decor","Shelf, mirror or art — first item","$59","",""],["Hanging & Decor","Each additional item","+$20","same visit",""],["Hanging & Decor","Gallery wall (up to 6 frames)","from $129","",""],["Hanging & Decor","Curtain rod or blinds","$45","per window",""],["Hanging & Decor","Accent wall — board & batten / shiplap","from $399","per wall · materials extra",""],["Hanging & Decor","Closet shelving / organizer install","from $149","",""],["Kitchen & Bath Touch-ups","Cabinet knobs & pulls install","from $3 / piece","minimum $99",""],["Kitchen & Bath Touch-ups","Adjust or fix cabinet doors","from $79","",""],["Kitchen & Bath Touch-ups","Towel bars & bath accessories","from $69","up to 3 pieces",""],["Kitchen & Bath Touch-ups","Grab bar install","from $89","anchored into studs",""],["Kitchen & Bath Touch-ups","Recaulk tub or shower","from $149","",""],["Kitchen & Bath Touch-ups","Recaulk kitchen counter / backsplash","from $99","",""],["Kitchen & Bath Touch-ups","Dishwasher installation","from $139","built-in, under-counter",""],["Kitchen & Bath Touch-ups","Garbage disposal replacement","from $109","",""],["Kitchen & Bath Touch-ups","Toilet replacement","from $199","your toilet · new wax ring & supply line · base caulked",""],["Kitchen & Bath Touch-ups","Flange repair (repair ring)","+$69","if the flange is damaged or sits below floor level",""],["Furniture Assembly","Small item (nightstand, chair)","from $49","",""],["Furniture Assembly","Dresser, desk or bed","from $89","",""],["Furniture Assembly","IKEA PAX — first section (up to 100 cm wide, 201 cm high)","from $149","hinged doors included",""],["Furniture Assembly","PAX — each additional section","+$110","",""],["Furniture Assembly","PAX — tall frames (236 cm)","+$40","per section",""],["Furniture Assembly","PAX — sliding doors","+$70","per pair · two-person job",""],["Furniture Assembly","PAX — drawers & interior organizers","+$12","each",""],["Furniture Assembly","Outdoor furniture / grill / playset","from $99","playsets quoted by size",""],["Furniture Assembly","Multi-station home gym assembly","from $199","two-person crew · quoted from photos",""],["Doors & Trim","Fix a sticking door","from $79","",""],["Doors & Trim","Replace handle or deadbolt","from $49","per door · hardware by you",""],["Doors & Trim","Smart lock install","from $79","",""],["Doors & Trim","Baseboard / trim install","from $4 / ln ft","minimum $199",""],["Doors & Trim","Replace interior door (pre-hung)","from $229","door by you",""],["Safety & Childproofing","Baby gates install","from $59","per gate",""],["Safety & Childproofing","Cabinet locks & furniture anchors","from $99","up to 10 pieces",""],["Safety & Childproofing","Smoke / CO detector swap (battery)","from $29","per unit",""],["Haul-Away & Debris","Job debris removal","not offered","job debris is bagged & left on site — removal is the customer's responsibility",""],["Hourly & Visits","Service call (minimum)","$120","includes first 2 hours of labor",""],["Hourly & Visits","Each additional hour","$65 / hr","",""],["Hourly & Visits","Half day — 4 hours","$299","great for punch lists",""],["Hourly & Visits","Full day — 8 hours","$549","",""],["Hourly & Visits","Material pickup","at cost + $25","small items only · receipts provided",""],["Hourly & Visits","Outside our service area","+$25","trip fee",""],["Hourly & Visits","On-site estimate visit","$65","credited in full if you book within 30 days · photo estimates are free",""],["Hourly & Visits","Second pair of hands (helper)","+$60","covers the first 2 hours · then +$35 / hr",""]],"zips":[["78613","Cedar Park"],["78641","Leander"],["78681","Round Rock"],["78664","Round Rock"],["78665","Round Rock"],["78717","North Austin"],["78729","North Austin"],["78750","North Austin"],["78726","North Austin"],["78660","Pflugerville"],["78628","Georgetown"],["78626","Georgetown"]],"reviews":[],"gallery":[["Tile & Bath","Bathroom renovation — completed","","","","images/work-01.jpg",true],["Tile & Bath","Bathroom remodel — tub and shower tile, matte black fixtures","","","","images/work-02.jpg",true],["Tile & Bath","Bathroom renovation — vanity, mirror and tile","","","","images/work-03.jpg",true],["Tile & Bath","Tile flooring and interior finish work","","","","images/work-04.jpg",true],["Kitchen","Kitchen — range hood installation","","","","images/work-05.jpg",true],["Tile & Bath","Large-format tile installation","","","","images/work-06.jpg",true],["Tile & Bath","Bathroom waterproofing before tile — done right","","","","images/work-07.jpg",true],["Tile & Bath","Tile work around the tub","","","","images/work-08.jpg",true],["Tile & Bath","Tile detail — clean edges and tight joints","","","","images/work-09.jpg",true],["Tile & Bath","Custom tile work — concealed-frame enclosure","","","","images/work-10.jpg",true]]};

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
  // A session token (issued at login after password + authenticator code)
  // can stand in for the password on later calls.
  var viaToken = body.token && checkSession_(props, String(body.token));
  if (!viaToken) {
    if (!verifyPw_(body.pw)) {
      var fails = Number(props.getProperty('LOGIN_FAILS') || 0) + 1;
      if (fails >= MAX_FAILS) {
        props.setProperty('LOGIN_LOCK_UNTIL', String(Date.now() + LOCK_MS));
        props.setProperty('LOGIN_FAILS', '0');
        telegram_('🔒 <b>VR Craft admin locked</b> for ~15 minutes after too many wrong passwords.');
        return { ok: false, error: 'Too many wrong passwords. Admin is locked for ~15 minutes.' };
      }
      props.setProperty('LOGIN_FAILS', String(fails));
      return { ok: false, error: 'Wrong password.' };
    }
    // Second factor: if an authenticator secret is enrolled, the login
    // action must also carry a valid 6-digit code. Other actions keep
    // working with the password alone only until enrollment — after that
    // the token from a full login is the normal path.
    if (body.action === 'admin_login' && props.getProperty('TOTP_SECRET')) {
      if (!verifyTotp_(props.getProperty('TOTP_SECRET'), body.code)) {
        var cfails = Number(props.getProperty('LOGIN_FAILS') || 0) + 1;
        if (cfails >= MAX_FAILS) {
          props.setProperty('LOGIN_LOCK_UNTIL', String(Date.now() + LOCK_MS));
          props.setProperty('LOGIN_FAILS', '0');
          telegram_('🔒 <b>VR Craft admin locked</b> for ~15 minutes after too many wrong authenticator codes.');
          return { ok: false, error: 'Too many wrong codes. Admin is locked for ~15 minutes.' };
        }
        props.setProperty('LOGIN_FAILS', String(cfails));
        return { ok: false, needCode: true, error: 'Enter the 6-digit code from your authenticator app.' };
      }
    }
    // Once 2FA is enrolled, the password alone no longer authorizes data
    // actions — they need the session token from a full (password + code)
    // login.
    if (body.action !== 'admin_login' && props.getProperty('TOTP_SECRET')) {
      return { ok: false, error: 'Session expired. Log in again with your password and code.' };
    }
  }
  props.setProperty('LOGIN_FAILS', '0');

  var ss = ss_();
  switch (body.action) {
    case 'admin_login':
      return {
        ok: true,
        token: viaToken ? String(body.token) : makeSession_(props),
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
    case 'admin_stats':
      return { ok: true, stats: stats_(ss) };
    case 'admin_client_check':
      return Object.assign({ ok: true }, clientCheck_(ss, body.phone || ''));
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
    var parent = folder_(LEADS_FOLDER, 'LEADS_FOLDER_ID');
    var cf = clientFolder_(parent, body.Name, body.Phone);
    var stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
    body.photos.slice(0, 5).forEach(function (p) {
      if (p && p.data) {
        try { photoUrls.push(saveImage_(stamp + '_' + (p.name || 'photo.jpg'), p.type, p.data, false, cf).getUrl()); }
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
    var owner = 'different.usa.things+1@gmail.com';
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

  // Instant Telegram alert to the owner (no-op until SETUP_7/8 stored the
  // bot token and chat id in Script Properties).
  telegram_('🔔 <b>New lead — ' + escTg_(byField.Name || 'no name') + '</b>\n' +
    'Service: ' + escTg_(byField.Service || 'handyman') + '\n' +
    '📞 ' + escTg_(byField.Phone || '') + '\n' +
    'ZIP: ' + escTg_(byField.ZIP || '') + ' · Timing: ' + escTg_(byField.Timing || '') +
    (byField.Details ? '\n\n' + escTg_(String(byField.Details).slice(0, 500)) : '') +
    (photoUrls.length ? '\n\n📷 ' + photoUrls.length + ' photo(s) in Drive' : ''));

  return { ok: true };
}

/* ===================== CRM stats (admin only) ==========================
   Aggregates ONLY — counts and sums. No names, phones or notes ever leave
   the sheet through here. A job's EARNINGS = Amount − Materials (what the
   client paid minus what you spent on materials), counted for Jobs rows
   whose Status is Done or Paid (or left blank); Cancelled rows are
   ignored everywhere. A job's month is its Date column; a lead's month
   is its Timestamp. */

function parseDate_(v) {
  if (!v) return null;
  var d = (v instanceof Date) ? v : new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

function parseMoney_(v) {
  if (typeof v === 'number') return v;
  var n = parseFloat(String(v || '').replace(/[^0-9.\-]/g, ''));
  return isNaN(n) ? 0 : n;
}

function digits_(v) { return String(v || '').replace(/\D/g, '').slice(-10); }

function stats_(ss) {
  var now = new Date();
  var cy = now.getFullYear(), cm = now.getMonth();
  function inMonth(d, y, m) { return !!d && d.getFullYear() === y && d.getMonth() === m; }

  var leads = readRows_(ss, TABS.leads);
  var byStatus = {};
  LEAD_STATUSES.forEach(function (s) { byStatus[s] = 0; });
  var leadsMonth = 0, estimatesMonth = 0, bookedMonth = 0;
  leads.forEach(function (r) {
    var st = String(r[1] || 'New');
    if (byStatus[st] === undefined) byStatus[st] = 0;
    byStatus[st]++;
    if (inMonth(parseDate_(r[0]), cy, cm)) {
      leadsMonth++;
      if (['Estimate sent', 'Booked', 'Done'].indexOf(st) >= 0) estimatesMonth++;
      if (['Booked', 'Done'].indexOf(st) >= 0) bookedMonth++;
    }
  });

  var jobs = readRows_(ss, TABS.jobs);
  var earnedMonth = 0, jobsMonth = 0, earnedAll = 0, grossMonth = 0, materialsMonth = 0;
  var bySource = {};
  var series = [];
  for (var i = 5; i >= 0; i--) {
    var dt = new Date(cy, cm - i, 1);
    series.push({ y: dt.getFullYear(), m: dt.getMonth(), earned: 0, jobs: 0 });
  }
  // Net-earnings buckets for the last 12 months, keyed by year*12+month.
  var buckets = {};
  jobs.forEach(function (r) {
    var st = String(r[8] || '');
    if (st === 'Cancelled') return;
    var doneLike = (st === 'Done' || st === 'Paid' || st === '');
    if (!doneLike) return;
    var net = parseMoney_(r[5]) - parseMoney_(r[6]);
    var d = parseDate_(r[0]);
    earnedAll += net;
    var src = String(r[7] || 'Other');
    bySource[src] = (bySource[src] || 0) + net;
    if (d) {
      var key = d.getFullYear() * 12 + d.getMonth();
      buckets[key] = (buckets[key] || 0) + net;
      series.forEach(function (s) {
        if (d.getFullYear() === s.y && d.getMonth() === s.m) { s.earned += net; s.jobs++; }
      });
      if (inMonth(d, cy, cm)) {
        jobsMonth++; earnedMonth += net;
        grossMonth += parseMoney_(r[5]); materialsMonth += parseMoney_(r[6]);
      }
    }
  });
  function sumLast(n) {
    var total = 0;
    for (var k = 0; k < n; k++) {
      var dd = new Date(cy, cm - k, 1);
      total += buckets[dd.getFullYear() * 12 + dd.getMonth()] || 0;
    }
    return total;
  }

  var clients = readRows_(ss, TABS.clients);
  var tags = { Regular: 0, VIP: 0, Problem: 0 };
  clients.forEach(function (r) {
    var t = String(r[2] || 'Regular');
    if (tags[t] !== undefined) tags[t]++;
  });

  var MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function r2(n) { return Math.round(n * 100) / 100; }
  return {
    monthLabel: MN[cm] + ' ' + cy,
    leadsMonth: leadsMonth, estimatesMonth: estimatesMonth, bookedMonth: bookedMonth,
    leadsTotal: leads.length, leadsByStatus: byStatus,
    jobsMonth: jobsMonth, earnedMonth: r2(earnedMonth), earnedAll: r2(earnedAll),
    earned3: r2(sumLast(3)), earned6: r2(sumLast(6)), earned12: r2(sumLast(12)),
    grossMonth: r2(grossMonth), materialsMonth: r2(materialsMonth),
    earnedBySource: bySource,
    series: series.map(function (s) { return { label: MN[s.m], earned: r2(s.earned), jobs: s.jobs }; }),
    clientsTotal: clients.length, clientTags: tags
  };
}

function clientCheck_(ss, phone) {
  var want = digits_(phone);
  if (!want) return { found: false };
  var rows = readRows_(ss, TABS.clients);
  for (var i = 0; i < rows.length; i++) {
    if (digits_(rows[i][1]) === want) {
      return { found: true, name: String(rows[i][0] || ''),
               tag: String(rows[i][2] || 'Regular'), notes: String(rows[i][3] || '') };
    }
  }
  return { found: false };
}

/* ============================ telegram =================================
   Optional instant alerts to the OWNER's Telegram (lead notifications +
   admin lockout warning). The bot token and chat id live ONLY in Script
   Properties (set via Sheet menu items 7 and 8) — never in code. Until
   both are set, telegram_() is a silent no-op. The Bot API is free; the
   token is a password — if it ever leaks, revoke it in @BotFather. */

function escTg_(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function telegram_(html) {
  try {
    var props = PropertiesService.getScriptProperties();
    var token = props.getProperty('TELEGRAM_TOKEN');
    var chat = props.getProperty('TELEGRAM_CHAT_ID');
    if (!token || !chat) return;
    UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ chat_id: chat, text: html, parse_mode: 'HTML' })
    });
  } catch (ignore) { /* an alert failure must never break the main flow */ }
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

function saveImage_(name, type, b64, sharePublic, folderOverride) {
  var blob = Utilities.newBlob(Utilities.base64Decode(b64), type || 'image/jpeg', name || 'photo.jpg');
  var folder = folderOverride || (sharePublic ? folder_(GALLERY_FOLDER, 'GALLERY_FOLDER_ID')
                                               : folder_(LEADS_FOLDER, 'LEADS_FOLDER_ID'));
  var file = folder.createFile(blob);
  if (sharePublic) file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return file;
}

/* One subfolder per client inside the private lead-photos folder, matched
   by phone number: a returning client's photos land in the same folder,
   so their whole photo history stays in one place. The folder name is
   "Name — phonedigits", which also makes the client searchable in Drive
   by phone number. */
function clientFolder_(parent, name, phone) {
  var digits = String(phone || '').replace(/\D/g, '');
  if (digits.length >= 7) {
    var it = parent.getFolders();
    while (it.hasNext()) {
      var f = it.next();
      if (f.getName().slice(-digits.length) === digits) return f;
    }
  }
  var clean = String(name || 'No name').replace(/[\\\/:*?"<>|]/g, '').trim() || 'No name';
  var label = clean + (digits ? ' — ' + digits : '');
  var existing = parent.getFoldersByName(label);
  return existing.hasNext() ? existing.next() : parent.createFolder(label);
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

/* ===================== two-factor (TOTP) & sessions ====================
   Optional second factor for the admin: a standard authenticator app
   (Google Authenticator, Authy, 1Password…) showing a 6-digit code that
   changes every 30 seconds (RFC 6238, HMAC-SHA1). The shared secret lives
   ONLY in Script Properties. Enroll or disable it from the Sheet menu
   (VR Craft → 4 / 5) — access to the Sheet is the recovery path, so keep
   your Google account itself protected with Google's own 2-Step
   Verification. After a full login the web app gets a 12-hour session
   token, so the code is asked once per login, not on every click. */

var SESSION_MS = 12 * 60 * 60 * 1000;

function makeSession_(props) {
  var token = Utilities.getUuid() + Utilities.getUuid();
  var all = {};
  try { all = JSON.parse(props.getProperty('SESSIONS') || '{}'); } catch (ignore) { all = {}; }
  var now = Date.now();
  Object.keys(all).forEach(function (k) { if (all[k] < now) delete all[k]; });
  all[token] = now + SESSION_MS;
  props.setProperty('SESSIONS', JSON.stringify(all));
  return token;
}

function checkSession_(props, token) {
  try {
    var all = JSON.parse(props.getProperty('SESSIONS') || '{}');
    return !!(all[token] && all[token] > Date.now());
  } catch (ignore) { return false; }
}

var B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode_(bytes) {
  var out = '', buf = 0, bits = 0;
  bytes.forEach(function (b) {
    buf = (buf << 8) | (b & 0xff); bits += 8;
    while (bits >= 5) { out += B32[(buf >> (bits - 5)) & 31]; bits -= 5; }
  });
  if (bits > 0) out += B32[(buf << (5 - bits)) & 31];
  return out;
}

function base32Decode_(s) {
  var out = [], buf = 0, bits = 0;
  String(s).toUpperCase().replace(/[^A-Z2-7]/g, '').split('').forEach(function (ch) {
    buf = (buf << 5) | B32.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((buf >> (bits - 8)) & 0xff); bits -= 8; }
  });
  return out;
}

function toSigned_(bytes) { return bytes.map(function (b) { return b > 127 ? b - 256 : b; }); }

function totpCode_(secretB32, counter) {
  var key = toSigned_(base32Decode_(secretB32));
  var msg = [0, 0, 0, 0, 0, 0, 0, 0];
  var c = counter;
  for (var i = 7; i >= 0; i--) { msg[i] = c & 0xff; c = Math.floor(c / 256); }
  var sig = Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_1, toSigned_(msg), key);
  var bytes = sig.map(function (b) { return b & 0xff; });
  var off = bytes[19] & 0x0f;
  var code = ((bytes[off] & 0x7f) << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3];
  return ('000000' + (code % 1000000)).slice(-6);
}

function verifyTotp_(secretB32, code) {
  var given = String(code || '').replace(/\D/g, '');
  if (!secretB32 || given.length !== 6) return false;
  var counter = Math.floor(Date.now() / 30000);
  for (var w = -1; w <= 1; w++) {
    if (totpCode_(secretB32, counter + w) === given) return true;
  }
  return false;
}

/* ============================ setup (run once) ========================= */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('VR Craft')
    .addItem('1) Create tabs & seed data', 'SETUP_1_createTabsAndSeed')
    .addItem('2) Set admin password', 'SETUP_2_setAdminPassword')
    .addItem('3) CRM: Clients tab & status dropdowns', 'SETUP_3_crm')
    .addItem('4) Two-factor: 1) Show QR code', 'SETUP_4a_totpQr')
    .addItem('5) Two-factor: 2) Confirm with code', 'SETUP_4b_totpConfirm')
    .addItem('6) Two-factor: turn OFF', 'SETUP_5_totpOff')
    .addItem('7) Telegram alerts: 1) Set bot token', 'SETUP_7_telegramToken')
    .addItem('8) Telegram alerts: 2) Finish & test', 'SETUP_8_telegramFinish')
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

/* Run ONCE from the Sheet menu (VR Craft → 3) after pasting this version:
   creates the Clients tab and puts dropdown lists into Leads.Status,
   Jobs.Source, Jobs.Status and Clients.Tag. Safe to re-run — it never
   touches existing data rows. */
function SETUP_3_crm() {
  var ss = ss_();
  Object.keys(HEADERS).forEach(function (tab) { ensureTab_(ss, tab); });
  // Migrate an existing Jobs tab: insert the Materials column after Amount
  // (existing rows shift right, nothing is lost). Fresh tabs already have it.
  var jsh = ss.getSheetByName(TABS.jobs);
  var jhead = jsh.getRange(1, 1, 1, jsh.getMaxColumns()).getValues()[0].map(String);
  if (jhead.indexOf('Materials') < 0 && jhead.indexOf('Amount') >= 0) {
    jsh.insertColumnAfter(jhead.indexOf('Amount') + 1);
    jsh.getRange(1, jhead.indexOf('Amount') + 2).setValue('Materials');
  }
  dropdown_(ss, TABS.leads, 'B', LEAD_STATUSES);
  dropdown_(ss, TABS.jobs, 'H', JOB_SOURCES);
  dropdown_(ss, TABS.jobs, 'I', JOB_STATUSES);
  dropdown_(ss, TABS.clients, 'C', CLIENT_TAGS);
  [TABS.leads, TABS.jobs, TABS.clients].forEach(function (tab) {
    var sh = ss.getSheetByName(tab);
    if (sh) sh.setFrozenRows(1);
  });
  SpreadsheetApp.getUi().alert('CRM ready: Clients tab created; dropdowns added to Leads (Status), ' +
    'Jobs (Source, Status) and Clients (Tag).\n\nLead statuses: ' + LEAD_STATUSES.join(', ') +
    '.\nNow redeploy the web app (Deploy → Manage deployments → New version) so the admin dashboard can read the stats.');
}

function dropdown_(ss, tab, col, values) {
  var sh = ss.getSheetByName(tab);
  if (!sh) return;
  var rule = SpreadsheetApp.newDataValidation()
    .requireValueInList(values, true).setAllowInvalid(true).build();
  sh.getRange(col + '2:' + col + '1000').setDataValidation(rule);
}

/* Two-factor enrollment, in TWO separate menu steps — Google stacks its
   dialogs, so a QR window and a code prompt must never be open at once.
   Step 1 (menu item 4) generates the secret, parks it as TOTP_PENDING
   (NOT active) and shows only the QR dialog. Step 2 (menu item 5) asks
   for the code; only a valid code promotes the pending secret to the
   active TOTP_SECRET — a bad scan can never lock you out. */
function SETUP_4a_totpQr() {
  var ui = SpreadsheetApp.getUi();
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('TOTP_SECRET')) {
    ui.alert('Two-factor is already ON. To redo it, turn it OFF first (menu item 6), then start again at item 4.');
    return;
  }
  var raw = [];
  for (var i = 0; i < 20; i++) raw.push(Math.floor(Math.random() * 256));
  var secret = base32Encode_(raw);
  props.setProperty('TOTP_PENDING', secret);
  var url = 'otpauth://totp/VRCraft:admin?secret=' + secret + '&issuer=VRCraft';
  var html = HtmlService.createHtmlOutput(
    '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">' +
    '<p>Open your authenticator app (Google Authenticator, Authy, 1Password…) and scan:</p>' +
    '<p style="text-align:center"><img src="https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=' +
    encodeURIComponent(url) + '" width="200" height="200" alt="QR"></p>' +
    '<p>No camera? Add the account manually with this key:<br><b style="font-size:16px;letter-spacing:1px">' +
    secret + '</b></p>' +
    '<p><b>Then close this window</b> and run menu item <b>5) Two-factor: 2) Confirm with code</b> ' +
    'and type the 6-digit code the app shows. Two-factor turns ON only after that code matches.</p></div>')
    .setWidth(360).setHeight(430);
  ui.showModalDialog(html, 'Two-factor — step 1: scan the QR code');
}

function SETUP_4b_totpConfirm() {
  var ui = SpreadsheetApp.getUi();
  var props = PropertiesService.getScriptProperties();
  var pending = props.getProperty('TOTP_PENDING');
  if (props.getProperty('TOTP_SECRET')) {
    ui.alert('Two-factor is already ON.');
    return;
  }
  if (!pending) {
    ui.alert('No QR code is waiting. Run menu item 4 first (it shows the QR code), scan it, then come back here.');
    return;
  }
  var resp = ui.prompt('Two-factor — step 2', 'Type the current 6-digit code from the app:', ui.ButtonSet.OK_CANCEL);
  if (resp.getSelectedButton() !== ui.Button.OK) return;
  if (!verifyTotp_(pending, resp.getResponseText())) {
    ui.alert('That code did not match — two-factor is still OFF. The same QR/account stays valid: ' +
      'just run this menu item again and type the code the app shows now (codes change every 30 seconds).');
    return;
  }
  props.setProperty('TOTP_SECRET', pending);
  props.deleteProperty('TOTP_PENDING');
  props.deleteProperty('SESSIONS');
  ui.alert('Two-factor is ON. From the next login, admin.html will ask for the password AND the app code.');
}

function SETUP_5_totpOff() {
  var ui = SpreadsheetApp.getUi();
  var props = PropertiesService.getScriptProperties();
  props.deleteProperty('TOTP_SECRET');
  props.deleteProperty('TOTP_PENDING');
  props.deleteProperty('SESSIONS');
  ui.alert('Two-factor is OFF. The admin now asks for the password only.');
}

/* Telegram alerts, step 1: store the bot token. Create the bot first:
   in Telegram open @BotFather → /newbot → pick a name and username →
   it replies with a token. Paste that token here. It is stored only in
   Script Properties. */
function SETUP_7_telegramToken() {
  var ui = SpreadsheetApp.getUi();
  var resp = ui.prompt('Telegram alerts — step 1',
    'Paste the bot token from @BotFather (looks like 123456789:AA…). It is stored only in Script Properties, never in the code.',
    ui.ButtonSet.OK_CANCEL);
  if (resp.getSelectedButton() !== ui.Button.OK) return;
  var token = resp.getResponseText().trim();
  if (token.indexOf(':') < 5) { ui.alert('That does not look like a bot token (it should contain a colon). Nothing was saved.'); return; }
  PropertiesService.getScriptProperties().setProperty('TELEGRAM_TOKEN', token);
  ui.alert('Token saved. Now open YOUR bot in Telegram, press Start (or send it any message, e.g. /start), ' +
    'then run menu item 8) Telegram alerts: 2) Finish & test.');
}

/* Telegram alerts, step 2: read the chat id from the message you sent the
   bot, store it, and send a test alert. */
function SETUP_8_telegramFinish() {
  var ui = SpreadsheetApp.getUi();
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty('TELEGRAM_TOKEN');
  if (!token) { ui.alert('No bot token yet. Run menu item 7 first.'); return; }
  var res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/getUpdates', { muteHttpExceptions: true });
  var data = JSON.parse(res.getContentText());
  var chatId = null;
  if (data && data.ok && data.result && data.result.length) {
    for (var i = data.result.length - 1; i >= 0; i--) {
      var m = data.result[i].message || (data.result[i].edited_message || {});
      if (m.chat && m.chat.id) { chatId = String(m.chat.id); break; }
    }
  }
  if (!chatId) {
    ui.alert('The bot has not received any message from you yet. Open the bot in Telegram, press Start (or send /start), then run this item again.');
    return;
  }
  props.setProperty('TELEGRAM_CHAT_ID', chatId);
  telegram_('✅ <b>VR Craft lead alerts are ON.</b>\nNew website leads will arrive here instantly, alongside the email.');
  ui.alert('Done: chat connected and a test message sent to your Telegram. Check the bot chat — you should see the ✅ message.');
}

/* Run this ONCE from the script editor (Run → testEmail) to grant the script
   permission to send email and verify lead notifications arrive. */
function testEmail() {
  var owner = 'different.usa.things+1@gmail.com';
  MailApp.sendEmail(owner, 'VR Craft — test email',
    'If you received this message, website lead notifications will work.\nSent to: ' + owner);
}
