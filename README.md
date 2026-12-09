# ZeroTier Manager for GNOME Shell

A panel extension that brings the ZeroTier desktop app's controls to GNOME
(Shell 48–50), plus one-click full-tunnel routing and usage graphs.

## Features

- **Networks** – every joined or remembered network has a switch to connect or
  suspend it. Suspended networks keep their saved options and stay in the list
  until you choose *Forget network*.
- **Per-network options** – Allow managed addresses, Allow global IPs, Allow DNS
  configuration, and Route all traffic (ZeroTier's "allow default route").
- **Details** – status, type, device, MAC, MTU, addresses, routes, DNS; copy the
  network ID or address; SSO sign-in link when a network requires it.
- **Node** – online state, version and node ID (copy button), link to ZeroTier
  Central, join by network ID.
- **Route all traffic** – a Quick Settings toggle (*ZT Tunnel*) with a network
  picker, a keyboard shortcut (default `Super+Alt+Z`), and a switch in each
  network's details. Only one network carries the default route at a time.
- **Usage graphs** – live download/upload rate (last 3 minutes) for all networks
  and per network, plus daily usage bars for the last 14 days. Optional live
  rate next to the panel icon.

## Install

    make install

Log out and back in (Wayland cannot load new extensions into a running shell),
then:

    gnome-extensions enable zerotier-manager@gnome-extension.local

## First run: access token

The ZeroTier service only accepts requests carrying its access token, which is
readable by root only. Open the menu and choose **Grant access…**; after a
password prompt the token is copied to `~/.zeroTierOneAuthToken` (mode 600), the
same per-user location `zerotier-cli` uses. From then on your user account can
control ZeroTier without sudo.

## Routing all traffic

The switch is only available for networks whose controller publishes a default
route (`0.0.0.0/0` via an exit node that forwards and NATs traffic) under
*Managed Routes*. If strict reverse-path filtering is active the extension asks
for permission to set `net.ipv4.conf.all.rp_filter=2`, which Linux needs for a
ZeroTier default route to pass traffic.

## Notes

- Usage is measured from the network interface counters while the extension is
  running; daily totals are stored in `~/.local/share/zerotier-manager/usage.json`.
- For development, `ZT_MANAGER_API_URL` and `ZT_MANAGER_TOKEN` point the
  extension at a mock service.

## Author and licence

Copyright © 2026 [Keith I Myers](https://kmyers.me).
Source: <https://github.com/KeithIMyers/gnome-shell-zerotier-manager-extension>

Licensed under GPL-3.0-or-later. See [LICENSE](LICENSE).
