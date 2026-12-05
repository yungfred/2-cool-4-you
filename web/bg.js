// background script
chrome.runtime.onMessage.addListener(handleMessage);
// disable icon for all tabs per default
chrome.runtime.onStartup.addListener(chrome.action.disable);
chrome.runtime.onInstalled.addListener(() => chrome.action.disable());

const MAX_USERS = 5000;

importScripts('js-libs/ExtPay.js');
var extpay = ExtPay('2-cool-4-you');
extpay.startBackground();

async function getPaymentStatus(sendResponse) {
  const user = await extpay.getUser();
  if (user.paid) {
    console.log("User paid.");
  } else {
    console.log("User did not pay.");
  }
  return user.paid;
}

function handleMessage(message, sender, sendResponse) {
  console.log("Got request: " + message);

  if(message.target !== "bs") {
    return;
  }

  if (message.msg === "activate_icon") {
    chrome.action.enable(sender.tab.id,sendResponse); // enable icon for tab with cs
  }
  if (message.msg === "set_userid") {
    chrome.storage.local.set({"userid": message.userID}, function() { 
      console.log("Setting userID to " + message.userID);
      sendResponse();
    });
  }
  if (message.msg === "get_userlist") {
    loadUsers().then(sendResponse);
  }
  if (message.msg === "remove_userlist") {
    removeUsers().then(sendResponse);
  }
  if (message.msg === "payment_status") {
    getPaymentStatus().then(sendResponse);
  }
  if (message.msg === "extpay_login") {
    extpay.openLoginPage();
  }
  if (message.msg === "extpay_buy") {
    extpay.openPaymentPage();
  }
  return true;
}

const IG_APP_ID = '936619743392459';

// Instagram retired the graphql query_hash endpoints; use the web API v1 instead.
async function instaQuery(userid, kind, users, maxId){
  const params = new URLSearchParams({count: '50'});
  if(maxId){
    params.set('max_id', maxId);
  }
  const req_url = `https://www.instagram.com/api/v1/friendships/${userid}/${kind}/?${params}`;
  console.log(req_url);

  const response = await fetch(req_url, {
    method: "GET",
    credentials: "include",
    headers: {"X-IG-App-ID": IG_APP_ID}
  });

  if(response.status === 429){
    throw {msg: "Too many requests, please try again later."};
  }
  if(response.status === 401 || response.status === 403){
    throw {msg: "Please log in to Instagram and reload the Instagram tab."};
  }

  let data;
  try {
    data = await response.json();
  } catch(e) {
    throw {msg: "Instagram returned an unexpected response (HTTP " + response.status + "). Please reload the Instagram tab and try again."};
  }
  console.log(data);

  if(data.status === "fail" || !Array.isArray(data.users)){
    throw {msg: data.message || "Too many requests, please try again later."};
  }

  for(const u of data.users){
    const id = String(u.pk_id ?? u.pk ?? u.id);
    if(users.some(existing => existing.id === id)){
      continue; // pages can overlap
    }
    users.push({
      id: id,
      username: u.username,
      full_name: u.full_name,
      is_verified: u.is_verified,
      profile_pic_url: u.profile_pic_url
    });
  }

  if(users.length >= MAX_USERS){
    throw {msg: kind === 'following' ? "You are following too many accounts." : "You have too many followers."};
  }

  if(data.next_max_id){
    return instaQuery(userid, kind, users, data.next_max_id);
  }
  return users;
}


function getUserid(){
  return new Promise(function(resolve, reject){
    chrome.storage.local.get(['userid'], function(result) {
      var userid = result.userid;

      if(!userid){
        reject({msg: "Could not detect your Instagram account. Please open instagram.com while logged in and reload the tab."});
      } else {
        console.info("userid is " + userid);
        resolve(userid);
      }
    });
  });
}


function getUsers(){
  return new Promise(function(resolve, reject){
    chrome.storage.local.get("users", function(result) {
      console.log("read users list: " + result);
      resolve(result);
    });
  });
}

function storeUsers(users){
  return new Promise(function(resolve, reject){
    chrome.storage.local.set({"users": users}, function() {
      console.log("userlist stored: ");
      console.log(users);
      resolve(users);
    });
  });
}

function removeUsers(){
  return new Promise(function(resolve, reject){
    chrome.storage.local.remove(['users'], function() {
      console.log("userlist removed");
      resolve();
    });
  });
}

function sortUsers(filtered){
  sorted = filtered.sort(function(a,b){
    if(a.is_verified === false && b.is_verified === true){
      return -1;
    } else if (a.is_verified === true && b.is_verified === false){
      return 1;
    } else {
      return 0;
    }
  });
  return sorted;
}

function filterUsers(following, followers){
  filtered = following.filter(function(elem){
    for(var i=0; i<followers.length; i++){
      if(followers[i].id === elem.id){
        return false;
      }
    }
    return true;
  });
  return filtered;
}

function refreshUsers(userid){
  return Promise.all([
    instaQuery(userid, 'following', [], null),
    instaQuery(userid, 'followers', [], null),
    removeUsers()
  ]).then(async result => {
    console.log("fetched data:");
    console.log(result);
    // store users
    filtered = filterUsers(result[0], result[1]);
    console.log("filtered len:" + filtered.length);
    sorted = sortUsers(filtered);
    with_pp = await store_profile_pics(sorted);
    return storeUsers(with_pp);
  });
}

function store_profile_pics(users) {
  return Promise.all(users.map(async user => {
    user.profile_pic_base64 = await toDataURL(user.profile_pic_url);
    return user;
  }))
}

function loadUsers(){
  console.log("Performing the queries");

  return getUserid().then(userid => {
    
    return getUsers().then(result => { 
      result.userid = userid;
      return Promise.resolve(result);
    });
  
  }).then(result => {
    
    if(!('users' in result)){
      return refreshUsers(result.userid);
    } else {
      console.log("sending cached results");
      return Promise.resolve(result.users);
    }

  }).then(result => {
    console.log("sending users");
    chrome.runtime.sendMessage({target: "ps", msg: "update_userlist", list: result});
  }).catch(function(error){
    console.info("something went wrong: ");
    console.info(error);
    // always notify the popup, otherwise it keeps spinning forever
    const msg = (error && error.msg) || "Something went wrong, please reload the Instagram tab and try again.";
    chrome.runtime.sendMessage({target: "ps", error: {msg: msg}}).catch(() => {});
  });
}

const toDataURL = url => fetch(url)
  .then(response => response.blob())
  .then(blob => new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => resolve(reader.result)
    reader.onerror = reject
    reader.readAsDataURL(blob)
  }))
  .catch(() => url) // fall back to the plain url if the picture cannot be fetched


// unfollow: POST to https://www.instagram.com/web/friendships/1234/unfollow/