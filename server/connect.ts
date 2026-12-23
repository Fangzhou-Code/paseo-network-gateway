import * as net from "node:net";
import * as os from "node:os";
import * as http from "node:http";
import { SocksClient } from "socks";
import type { Gateway } from "../shared/routing";

export function interfaces() {
  const entries = Object.entries(os.networkInterfaces()).flatMap(
    ([name, list]) => {
      const ip = list?.find((x) => x.family === "IPv4" && !x.internal);
      return ip ? [[name, ip.address] as const] : [];
    },
  );
  return new Map(entries);
}
const timeout = 12000;
export function authority(host: string, port: number) {
  return (net.isIPv6(host) ? "[" + host + "]" : host) + ":" + port;
}
function dial(
  host: string,
  port: number,
  device?: string,
): Promise<net.Socket> {
  const localAddress = device ? interfaces().get(device) : undefined;
  if (device && !localAddress) throw new Error("网卡不可用");
  return new Promise((resolve, reject) => {
    const socket = net.connect({
      host,
      port,
      localAddress,
      family: device ? 4 : undefined,
    });
    const timer = setTimeout(
      () => socket.destroy(new Error("连接超时")),
      timeout,
    );
    socket.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    socket.once("connect", () => {
      clearTimeout(timer);
      resolve(socket);
    });
  });
}
function httpTunnel(
  address: string,
  proxy: number,
  destination: string,
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: address,
      port: proxy,
      method: "CONNECT",
      path: destination,
      headers: { host: destination },
      agent: false,
    });
    const timer = setTimeout(() => req.destroy(new Error("连接超时")), timeout);
    req.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    req.once("connect", (res, socket, head) => {
      clearTimeout(timer);
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new Error("上游拒绝连接"));
        return;
      }
      socket.on("error", () => socket.destroy());
      if (head.length) socket.unshift(head);
      resolve(socket);
    });
    req.end();
  });
}
export async function connect(
  g: Gateway,
  host: string,
  port: number,
  tunnel: boolean,
) {
  if (g.kind === "system") return dial(host, port);
  if (g.kind === "adapter") return dial(host, port, g.device);
  const address = g.address ?? "127.0.0.1";
  if (g.kind === "http")
    return tunnel
      ? httpTunnel(address, g.port, authority(host, port))
      : dial(address, g.port);
  const result = await SocksClient.createConnection({
    command: "connect",
    proxy: { host: address, port: g.port, type: 5 },
    destination: { host, port },
    timeout,
  });
  return result.socket;
}
