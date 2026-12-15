/** Operator-configured executable adapters, inside the existing terminal sandbox. */
import {access,mkdir,writeFile,rename,rm,stat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {isAbsolute,join,delimiter} from 'node:path';
import {randomUUID} from 'node:crypto';
import {resolveWorkspacePath} from './workspacePaths';
const quote=(value:string)=>"'"+value.replace(/'/g,"'\\''")+"'";
export async function prepareTerminalEnvironment(root:string,base:NodeJS.ProcessEnv,configuration=process.env.PILO_TERMINAL_EXECUTABLES_JSON):Promise<NodeJS.ProcessEnv> {
 if(!configuration?.trim())return {...base};
 let parsed:unknown;try{parsed=JSON.parse(configuration);}catch{throw new Error('PILO_TERMINAL_EXECUTABLES_JSON must be an object of command names and absolute executable paths.');}
 if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error('PILO_TERMINAL_EXECUTABLES_JSON must be an object.');
 const entries=Object.entries(parsed);if(entries.length>16)throw new Error('Configure at most sixteen executable adapters.');
 if(!entries.length)return {...base};
 for(const [name,target] of entries){
  if(!/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(name)||typeof target!=='string'||!isAbsolute(target)||/[\r\n\0]/.test(target))throw new Error('Executable adapters need simple command names and absolute file paths.');
  const info=await stat(target);if(!info.isFile())throw new Error(`Configured executable ${name} is not a regular file.`);await access(target,constants.X_OK);
 }
 const dir=await resolveWorkspacePath(root,'.browser-agent-terminal-bin',true);await mkdir(dir,{recursive:true,mode:0o700});
 for(const [name,target] of entries){
  const output=await resolveWorkspacePath(root,join('.browser-agent-terminal-bin',name),true);
  const temporary=output+'.'+randomUUID()+'.tmp';
  try{await writeFile(temporary,'#!/bin/sh\nexec '+quote(target as string)+' "$@"\n',{mode:0o700,flag:'wx'});await rename(temporary,output);}finally{await rm(temporary,{force:true});}
 }
 return {...base,PATH:dir+delimiter+(base.PATH||'')};
}
