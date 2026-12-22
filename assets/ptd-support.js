/* Local draft only. Never transmit the draft or populate a third-party URL. */
(()=>{
  'use strict';
  const item=new URLSearchParams(location.search).get('item')||'';
  if(!/^(?:\/ai-news\/[0-9a-f]{24}\.html|\/media\/[\w-]{11}\.html|\/\?story=[0-9a-f]{24})$/.test(item))return;
  const $=id=>document.getElementById(id);
  const field=$('ptdCorrection');
  $('returnStory').href=item;
  field.value='Please review https://ptdtoday.com'+item+'\n\nThe claim I’m questioning is …\nI suggest …\nA public source is …';
  $('ptdReport').hidden=false;
  $('copyCorrection').onclick=async()=>{
    try{
      await navigator.clipboard.writeText(field.value);
      $('copyStatus').textContent='Draft copied. Paste it into a private message to PTD Today. Nothing has been sent.';
    }catch{
      field.focus();field.select();
      $('copyStatus').textContent='Select Copy on your device to copy the highlighted text.';
    }
  };
})();
