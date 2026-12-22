// Prepare the single-module Worker for Cloudflare's dashboard editor.
// Keep the Wrangler entry point and its normal ES imports unchanged.
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const read=name=>readFileSync(new URL(name,import.meta.url),'utf8').replace(/\r\n/g,'\n');
export function bundle(){
  const entry=read('worker.mjs'),activity=read('history.mjs').replace(/^export /gm,'');
  if(!entry.startsWith("import {history} from './history.mjs';"))throw Error('Check the Worker imports.');
  return "// PTD Today discussion service v1.1. Generated with node engagement/dashboard.mjs\n"+
    'const history=(()=>{\n'+activity+'\nreturn history;\n})();\n'+entry.slice(entry.indexOf('\n')+1);
}
if(process.argv[1]===fileURLToPath(import.meta.url))
  writeFileSync(new URL('dashboard.txt',import.meta.url),bundle());
