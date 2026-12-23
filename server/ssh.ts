import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  unlinkSync,
  rmdirSync,
} from "node:fs";
import { join, delimiter } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";

// Windows direct process launch searches for .exe, not shell scripts. Keep the
// original argument tail intact (including quotes) and never involve cmd.exe.
const windowsLauncher = String.raw`
using System;
using System.Diagnostics;
using System.IO;
class GatewaySsh {
  static int Main() {
    var args = Environment.CommandLine.TrimStart();
    int first = args.StartsWith("\"") ? args.IndexOf('"', 1) + 1 : args.IndexOfAny(new char[] {' ', '\t'});
    var tail = first > 0 ? args.Substring(first) : "";
    var script = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "launch.cjs"));
    var options = new ProcessStartInfo("node.exe", "\"" + script + "\" " + tail);
    options.UseShellExecute = false;
    using (var child = Process.Start(options)) {
      child.WaitForExit();
      return child.ExitCode;
    }
  }
}
`;

function buildWindowsLauncher(root: string) {
  const windows = process.env.SystemRoot ?? "C:\\Windows";
  const compiler = ["Framework64", "Framework"]
    .map((dir) => join(windows, "Microsoft.NET", dir, "v4.0.30319", "csc.exe"))
    .find((p) => existsSync(p));
  if (!compiler || !existsSync(join(windows, "System32", "OpenSSH", "ssh.exe")))
    throw Error(
      "SSH routing requires Windows OpenSSH and the .NET Framework C# compiler.",
    );
  // The input is the fixed source above. No agent, target or SSH arguments
  // are supplied at compile time. Build only once per plugin instance.
  execFileSync(
    compiler,
    [
      "/noconfig",
      "/nologo",
      "/reference:System.dll",
      "/target:exe",
      "/out:bin\\ssh.exe",
      "GatewaySsh.cs",
    ],
    { cwd: root, windowsHide: true, timeout: 15000, stdio: "pipe" },
  );
}

// Only installed in an opted-in agent's PATH. OpenSSH still handles its own
// host keys, authentication, user config and end-to-end encryption.
const launch = String.raw`
const {spawn}=require("node:child_process");
const path=require("node:path");
const windows=process.platform==="win32";
const executable=windows?path.join(process.env.SystemRoot,"System32","OpenSSH","ssh.exe"):"/usr/bin/ssh";
function quote(p){
 if(windows){
  if(/["%]/.test(p)) throw Error("Unsupported path for OpenSSH");
  return '"'+p.replaceAll("\\","/")+'"';
 }
 return "'"+p.replaceAll("'","'\\''")+"'";
}
const command=quote(process.execPath)+" "+quote(path.join(__dirname,"proxy.cjs"))+" %h %p";
const child=spawn(executable,["-o","ProxyCommand="+command,...process.argv.slice(2)],{stdio:"inherit",shell:false});
child.on("error",()=>{console.error("Unable to launch system OpenSSH");process.exitCode=1});
child.on("exit",code=>{process.exitCode=code??1});
`;
const proxy = String.raw`
const http=require("node:http");
const net=require("node:net");
const [host,port]=process.argv.slice(2);
const local=Number(process.env.PASEO_GATEWAY_SSH_PORT);
const validPort=n=>Number.isInteger(n)&&n>0&&n<=65535;
if(!validPort(local)||!validPort(Number(port))||(!net.isIP(host)&&!/^[a-zA-Z0-9.-]+$/.test(host))) process.exit(1);
const target=(net.isIPv6(host)?"["+host+"]":host)+":"+port;
const fail=()=>{console.error("Network Gateway: SSH route unavailable");process.exit(1)};
const req=http.request({hostname:"127.0.0.1",port:local,method:"CONNECT",path:target,agent:false,
 headers:{Host:target,"X-Paseo-Protocol":"SSH"}});
req.once("error",fail);
req.setTimeout(15000,fail);
req.once("connect",(res,socket,head)=>{
 if(res.statusCode!==200) return fail();
 socket.setTimeout(0);
 socket.on("error",fail);
 process.stdin.on("error",fail);
 process.stdout.on("error",fail);
 if(head.length)process.stdout.write(head);
 socket.pipe(process.stdout);
 process.stdin.pipe(socket);
 socket.on("close",()=>{process.stdin.unpipe(socket);process.stdin.pause();process.stdin.destroy()});
});
req.end();
`;

export class SshLauncher {
  private dir?: string;
  private prepare() {
    if (this.dir) return this.dir;
    const root = mkdtempSync(join(tmpdir(), "paseo-gateway-"));
    this.dir = root;
    try {
      mkdirSync(join(root, "bin"), { mode: 0o700 });
      const write = (file: string, body: string) =>
        writeFileSync(join(root, file), body, { flag: "wx", mode: 0o700 });
      write("proxy.cjs", proxy);
      write("launch.cjs", launch);
      if (process.platform === "win32") {
        write("GatewaySsh.cs", windowsLauncher);
        buildWindowsLauncher(root);
      } else
        write(
          "bin/ssh",
          '#!/bin/sh\nexec node "$(dirname "$0")/../launch.cjs" "$@"\n',
        );
      return root;
    } catch (err) {
      this.dispose();
      throw err;
    }
  }
  configure(env: Record<string, string>, port: number) {
    const root = this.prepare();
    const key =
      Object.keys(env).find((k) =>
        process.platform === "win32"
          ? k.toUpperCase() === "PATH"
          : k === "PATH",
      ) ?? "PATH";
    env[key] =
      join(root, "bin") + delimiter + (env[key] ?? process.env.PATH ?? "");
    env.PASEO_GATEWAY_SSH_PORT = String(port);
    if (
      env.GIT_SSH_COMMAND ||
      env.GIT_SSH ||
      process.env.GIT_SSH_COMMAND ||
      process.env.GIT_SSH
    )
      return "custom" as const;
    const script = join(root, "launch.cjs")
      .replaceAll("\\", "/")
      .replaceAll("'", "'\\''");
    env.GIT_SSH_COMMAND = "node '" + script + "'";
    env.GIT_SSH_VARIANT = "ssh";
    return "active" as const;
  }
  dispose() {
    const dir = this.dir;
    this.dir = undefined;
    if (!dir) return;
    for (const file of [
      "bin/ssh",
      "bin/ssh.exe",
      "GatewaySsh.cs",
      "launch.cjs",
      "proxy.cjs",
    ]) {
      try {
        unlinkSync(join(dir, file));
      } catch {
        /* May already be gone. */
      }
    }
    for (const path of [join(dir, "bin"), dir])
      try {
        rmdirSync(path);
      } catch {
        /* Never remove unrelated files. */
      }
  }
}
