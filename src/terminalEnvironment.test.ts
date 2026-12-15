import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {spawnSync} from 'node:child_process';
import {prepareTerminalEnvironment} from './terminalEnvironment';
test('configured executables preserve literal arguments and do not modify the parent environment',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pilo-executable-'));
 try{
  const target=join(root,"real executable's path");await writeFile(target,'#!/bin/sh\nprintf \'%s\\n\' "$1"\n',{mode:0o700});
  const base={PATH:process.env.PATH,KEEP:'unchanged'};
  const env=await prepareTerminalEnvironment(root,base,JSON.stringify({fixture_adapter:target}));
  const literal='$HOME $(should-not-execute) `no`';
  const result=spawnSync('fixture_adapter',[literal],{env,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);assert.equal(result.stdout.trim(),literal);
  assert.equal(base.PATH,process.env.PATH);assert.equal(env.KEEP,'unchanged');
  await assert.rejects(prepareTerminalEnvironment(root,base,'{"../escape":"/bin/sh"}'),/simple command names/);
  await assert.rejects(prepareTerminalEnvironment(root,base,'{"bad":"relative/path"}'),/absolute/);
 }finally{await rm(root,{recursive:true,force:true});}
});
