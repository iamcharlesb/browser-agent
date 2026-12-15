import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runTerminalCommand, WORKSPACE_ROOT } from "./agentTools";
import { buildTerminalSpawnSpec, detectOsSandboxBackend } from "./osSandbox";

test("buildTerminalSpawnSpec fails closed by default when no OS sandbox backend exists", () => {
  const prev = process.env.PILO_TERMINAL_SANDBOX;
  delete process.env.PILO_TERMINAL_SANDBOX;
  try {
    assert.throws(
      () =>
        buildTerminalSpawnSpec("echo hi", {
          workspaceRoot: WORKSPACE_ROOT,
          cwd: WORKSPACE_ROOT,
          platform: "win32"
        }),
      /OS-level terminal sandbox is required by default/i
    );

    process.env.PILO_TERMINAL_SANDBOX = "unsafe-allow-unsandboxed";
    const optedOut = buildTerminalSpawnSpec("echo hi", {
      workspaceRoot: WORKSPACE_ROOT,
      cwd: WORKSPACE_ROOT,
      platform: "win32"
    });
    assert.equal(optedOut.backend, "none");
    assert.equal(optedOut.shell, true);
  } finally {
    if (prev === undefined) delete process.env.PILO_TERMINAL_SANDBOX;
    else process.env.PILO_TERMINAL_SANDBOX = prev;
  }
});

test("Pilo runTerminalCommand enforces OS sandbox confinement and process-tree cleanup", async () => {
  const backend = detectOsSandboxBackend();
  const insideDir = fs.mkdtempSync(path.join(WORKSPACE_ROOT, ".pilo-sandbox-test-"));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "pilo-terminal-outside-"));

  try {
    // 1. Writing inside workspace succeeds
    const insideFile = path.join(insideDir, "ok.txt");
    const okRes = await runTerminalCommand(
      `printf 'inside-ok' > ${JSON.stringify(insideFile)}`,
      insideDir,
      5_000,
      "agent"
    );
    assert.equal(okRes.exitCode, 0, okRes.stderr);
    assert.equal(fs.readFileSync(insideFile, "utf8"), "inside-ok");

    // 2. Writing outside workspace is blocked by OS sandbox (macOS Seatbelt / Linux bwrap)
    if (backend === "macos-seatbelt" || backend === "linux-bwrap") {
      const outsideFile = path.join(outsideDir, "escaped.txt");
      const escapedRes = await runTerminalCommand(
        `printf 'escaped' > ${JSON.stringify(outsideFile)}`,
        insideDir,
        5_000,
        "agent"
      );
      assert.notEqual(escapedRes.exitCode, 0);
      assert.equal(fs.existsSync(outsideFile), false);
    }

    // Cancellation coverage below waits for actual child readiness.
  } finally {
    fs.rmSync(insideDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

async function waitForFiles(files: string[]): Promise<void> {
  const deadline = Date.now() + 10000;
  while (!files.every(file => fs.existsSync(file))) {
    if (Date.now() >= deadline) throw new Error("Terminal child did not become ready");
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

for (const stop of ["abort", "parent-exit"] as const) {
  test(`terminal cleans reparented clean-environment children on ${stop}`, async () => {
    const workspace = fs.mkdtempSync(path.join(WORKSPACE_ROOT, ".pilo-orphan-test-"));
    const ready = path.join(workspace, "ready");
    const orphaned = path.join(workspace, "orphaned");
    const release = path.join(workspace, "release");
    const exit = path.join(workspace, "exit");
    const marker = path.join(workspace, "late-write");
    const worker = `const fs=require('fs');fs.writeFileSync(${JSON.stringify(ready)},'ready');
      const timer=setInterval(()=>{if(fs.existsSync(${JSON.stringify(release)})){
        fs.writeFileSync(${JSON.stringify(marker)},'escaped');clearInterval(timer);}},10);
      setTimeout(()=>process.exit(),15000).unref();`;
    const middle = `require('child_process').spawn(process.execPath,['-e',${JSON.stringify(worker)}],
      {detached:true,stdio:'ignore',env:{}}).unref();`;
    const parent = `const fs=require('fs');
      const middle=require('child_process').spawn(process.execPath,['-e',${JSON.stringify(middle)}],
      {detached:true,stdio:'ignore',env:{}});
      middle.on('exit',()=>fs.writeFileSync(${JSON.stringify(orphaned)},'exited'));
      setInterval(()=>{if(fs.existsSync(${JSON.stringify(exit)}))process.exit(0);},10);`;
    // Shell quoting must preserve the JavaScript's quotes and dollar signs.
    const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
    const controller = new AbortController();
    const pending = runTerminalCommand(`${quote(process.execPath)} -e ${quote(parent)}`,
      workspace,15000,"agent",controller.signal);
    try {
      await waitForFiles([ready,orphaned]);
      if (stop === "abort") controller.abort();
      else fs.writeFileSync(exit,"exit");
      const result = await pending;
      assert.equal(result.exitCode === 0,stop === "parent-exit",result.stderr);
      fs.writeFileSync(release,"release");
      await new Promise(resolve=>setTimeout(resolve,250));
      assert.equal(fs.existsSync(marker),false,"Reparented terminal child survived completion");
    } finally {
      controller.abort();
      await pending;
      fs.rmSync(workspace,{recursive:true,force:true});
    }
  });
}

test('configured executable adapters stay inside the same OS sandbox',async()=>{
 const previous=process.env.PILO_TERMINAL_EXECUTABLES_JSON;
 const inside=fs.mkdtempSync(path.join(WORKSPACE_ROOT,'.pilo-adapter-test-'));
 const outside=fs.mkdtempSync(path.join(os.tmpdir(),'pilo-adapter-outside-'));
 try{
  process.env.PILO_TERMINAL_EXECUTABLES_JSON=JSON.stringify({fixture_runtime:process.execPath});
  const ok=await runTerminalCommand("fixture_runtime -e 'console.log(7*6)'",inside,5000,'agent');
  assert.equal(ok.exitCode,0,ok.stderr);assert.equal(ok.stdout.trim(),'42');
  const file=path.join(outside,'not-allowed');
  const payload='require("fs").writeFileSync('+JSON.stringify(file)+',"blocked")';
  const quote=(value:string)=>"'"+value.replace(/'/g,"'\\''")+"'";
  const denied=await runTerminalCommand('fixture_runtime -e '+quote(payload),inside,5000,'agent');
  assert.notEqual(denied.exitCode,0);assert.equal(fs.existsSync(file),false);
 }finally{
  if(previous===undefined)delete process.env.PILO_TERMINAL_EXECUTABLES_JSON;else process.env.PILO_TERMINAL_EXECUTABLES_JSON=previous;
  fs.rmSync(inside,{recursive:true,force:true});fs.rmSync(outside,{recursive:true,force:true});
 }
});
