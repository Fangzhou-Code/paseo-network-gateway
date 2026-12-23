Network Gateway lets you choose how each Paseo agent sends proxy-aware HTTP(S) requests, OpenSSH connections and UDP datagrams to configured destinations. Open **Network Gateway** in the sidebar to compare agents, or **Network routing** beside a conversation to change that agent’s settings.

**Overview** connects agents on the left to gateways on the right. Select either side to highlight related connections. Running agents appear larger in blue. Agents marked finished and unread by Paseo within the past 24 hours appear larger in green. Inactive agents last updated at least seven days ago appear in gray. Agent status refreshes about every ten seconds and is independent of traffic.

**Usage** shows gateways used during the current recording period. **Routes** shows permitted defaults and rule destinations, including presets when routing is off. It is the initial view when no usage is available. Select an agent to see details, configure routing or view activity.

In **Search**, choose a workspace or search by workspace name, path or ID. Narrow the results by agent name, provider or ID. Filtering only changes the list and leaves routing rules unchanged.

**Activity** distinguishes agents with the same name by workspace and short ID. If only activity remains after an agent is archived, **Overview** and **Search** show its traffic by ID. Totals include traffic older than the 200 most recent connection entries.

## How routing works

Routing starts off. An enabled agent gets its own loopback HTTP proxy when its process starts. The first matching agent rule wins, followed by global rules and then the default gateway. You can override a global rule’s gateway for a single agent. Rules match exact hosts, domains including subdomains, literal IPv4 addresses or IPv4 ranges. An IP rule never resolves a hostname to find a match.

## Getting started

Use Paseo 0.22.1 or later on a trusted host. No plugin account or token is required. Start any VPN or local proxy you need separately. The plugin does not install software at runtime or change system routes, VPNs or proxy settings.

1. Open **Gateways**. A fresh configuration contains only the system route. Review discovered resources before adding one, or enter a loopback HTTP or SOCKS5 proxy without authentication. You can also select an adapter with an IPv4 address. Saving a gateway leaves routing off.
2. In **Routing**, choose the scope, default gateway and rules. The preview evaluates a destination without sending a request. **Permissions** allows all gateways initially. A global block applies to every agent.
3. Enable routing only for the agents you want. Changes to the switch take effect on the next agent start. You can confirm **Reload idle agent** to reopen an idle process. After switching off, forwarding stops and the previous environment returns on restart. Restart affected agents before removing the plugin.
4. Check **Activity** for forwarded requests. Rule changes affect new connections. Editing or blocking a gateway closes its connections. A blocked or unavailable gateway fails the request without retrying another route.

## Language and optional transports

Use **Language** in the main screen header to follow the Paseo language (the default), select English or select Simplified Chinese. This is stored on the device. Other devices, host routing settings and Paseo’s own interface are unaffected.

**OpenSSH** is off by default. Turn on both routing and **Route OpenSSH and Git SSH** globally or for one agent, then restart that agent. The plugin creates temporary launcher files on the host, prepends their directory to the agent’s PATH and sets GIT_SSH_COMMAND unless a Git SSH command is already configured in the environment. The files are removed on normal plugin shutdown. This requires Node.js on PATH and system OpenSSH (Windows OpenSSH or /usr/bin/ssh). On Windows the first opt-in uses the installed .NET Framework C# compiler to build a temporary ssh.exe from the included source. It downloads nothing. If the launcher cannot be built, agent startup fails rather than silently selecting a direct connection. An `ssh` or `ssh.exe` command that resolves to the launcher uses OpenSSH ProxyCommand with the agent’s local CONNECT proxy. The destination and port follow the same gateway rules. Upstream HTTP proxies may reject SSH ports.

OpenSSH still manages authentication and host keys. The launcher replaces existing ProxyCommand and jump-host routing. Leave it off for configurations that depend on them. Explicit executable paths, aliases, custom Git SSH commands, independent terminals, clients that reset PATH and existing multiplexed sessions may bypass it. The status indicates launch settings, not verified network traffic. Check Activity.

**UDP forwarding** is opt-in per agent. Select the agent in Routing, choose **Add destination**, enter a hostname or IPv4 address and a port, then save. Enable routing and restart the agent. Send UDP datagrams to the displayed 127.0.0.1 port instead of the remote address. The environment variable PASEO_GATEWAY_UDP lists the configured destination-to-loopback mappings as JSON at launch. Ports may change on restart. Deleting a target or disabling routing stops its relay. Each agent can have up to 16 destinations. Idle sender sessions expire after 30 seconds. During setup each sender can queue up to 256 packets, with a combined 1 MiB limit per destination. While logging is enabled, Routing shows packets the plugin drops during startup or overload. UDP delivery is not guaranteed.

System routing and adapter binding use IPv4. A SOCKS5 gateway must support UDP ASSOCIATE and return a local relay. HTTP proxies and ordinary OpenSSH dynamic forwarding cannot forward UDP. Unsupported or blocked routes do not fall back. A local UDP port is unauthenticated, so other processes on the same machine can send to its fixed destination. UDP is not encrypted by the plugin. Only applications sending to the displayed port use this relay. This does not intercept all traffic from a process.

## Discovery and data access

The Gateways tab refreshes discovery on the Paseo host every 30 seconds while open. On Windows, a read-only PowerShell query checks network interfaces, local system proxy entries and listeners for recognized programs. It reads local SSH process arguments to distinguish dynamic proxies from fixed forwards. It returns names, adapter status, loopback endpoints and forwarding types to the Paseo client. It does not return command lines, SSH destinations or logins. Other platforms and failed Windows queries use limited adapter-name detection. Discovery neither probes ports nor imports gateways automatically.

MotionPro may appear as an Array Networks adapter. A Clash proxy and its Meta virtual adapter are listed separately. The detected virtual adapter, fixed SSH forwards and unknown protocols are informational. A recognized SSH dynamic proxy can be added as SOCKS5. A listening port does not prove connectivity.

Paseo stores routing settings on the host. Clients with host access can see agent titles, IDs, providers, status, update times, attention flags, workspace names, paths and IDs, project names, network resources and activity. They can change settings and request an idle agent reload. By default, the last 200 connections and byte totals per agent ID and gateway ID are held in memory. Renaming a gateway preserves its total. A new gateway with the same name starts a separate total. Entries contain agent, destination host and port, time, rule, gateway, status and bytes. Turning off logging clears entries and totals. Restarting the plugin also clears them.

## Limits and privacy

- Enabled agents receive HTTP_PROXY, HTTPS_PROXY, ALL_PROXY and lowercase equivalents. Existing NO_PROXY exceptions are combined with loopback exclusions. Programs may ignore these settings. Permissions apply only to traffic forwarded by the plugin. NO_PROXY exceptions are specific to clients that honor them.
- The listener binds to 127.0.0.1 without authentication. Other local processes can use it. Only use trusted hosts and upstreams. Agent requests, including prompts and tool results sent by the agent to its provider, may traverse the selected upstream. Plain HTTP is visible to the proxy. HTTPS uses CONNECT tunnels without TLS interception. The plugin does not log paths, headers or bodies.
- Adapter mode binds the first available IPv4 address and relies on OS name resolution and routing. The selected gateway describes the next hop. It cannot verify or isolate physical exits. A local proxy may itself use a VPN.
