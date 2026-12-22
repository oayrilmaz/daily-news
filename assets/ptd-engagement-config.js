/* Verify the dedicated discussion service without sending a session. */
(()=>{
  'use strict';
  const endpoint='https://ptdtoday-article-engagement.ptdtoday.workers.dev';
  let pending;
  function ready(){
    if(location.origin!=='https://ptdtoday.com')return Promise.reject(Error('Open ptdtoday.com to participate.'));
    if(!pending)pending=fetch(endpoint+'/v1/discussion-ready',{
      credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(8000)
    }).then(async r=>{
      const x=await r.json();
      if(!r.ok||x.service!=='ptd-discussion-v1'||x.ready!==true)throw Error('Unavailable');
      return x;
    }).catch(()=>{pending=null;throw Error('Discussion is temporarily unavailable.');});
    return pending;
  }
  window.PTDDiscussionConfig=Object.freeze({endpoint,enabled:true,ready});
})();
