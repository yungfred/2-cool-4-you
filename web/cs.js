// content script
console.log("cs loaded");

/* searches for the logged in userID (cookie first, then DOM) */
function getUserID() {
  const cookie = document.cookie.match(/(?:^|;\s*)ds_user_id=(\d+)/);
  if (cookie) {
    return cookie[1];
  }
  const fullHtml = document.documentElement.outerHTML;
  const patterns = [
    /viewerId\\":\\"(\d+)/,
    /"viewerId":"(\d+)"/,
    /"viewer_id":"(\d+)"/
  ];
  for (const re of patterns) {
    const m = fullHtml.match(re);
    if (m) {
      return m[1];
    }
  }
  console.warn("2cool4you: could not find userID");
  return null;
}

// activiate icon on cs loading
chrome.runtime.sendMessage({"target": "bs", "msg": "activate_icon"});

// send userID to background script on cs loading
chrome.runtime.sendMessage({"target": "bs", "msg": "set_userid", "userID": getUserID()});