# Network Optimization — macOS

**Date:** 2026-05-21
**Machine:** jrg's Mac (macOS 26.4.1 / Build 25E253)
**ISP:** CenturyLink — Tucson, AZ
**Interface:** en0 (Wi-Fi, 802.11be / Wi-Fi 7 card)

---

## Baseline (pre-optimization)

| Metric | Value |
|--------|-------|
| Download | 214 Mbps |
| Upload | 214 Mbps |
| Ping | 46ms |
| Responsiveness (RPM) | 128 RPM / 465ms |
| Idle Latency | 47ms / 1268 RPM |
| Wi-Fi Band | 5GHz, 80MHz, ch 48 |
| PHY Mode | 802.11be |
| Signal / Noise | -56 dBm / -95 dBm (39 dB SNR) |
| DNS | 192.168.0.1 (router → CenturyLink upstream) |
| ECN | Disabled |

---

## Changes Applied

### 1. DNS — switched to Cloudflare

**Why:** Router was forwarding to CenturyLink's resolver. Cloudflare (1.1.1.1) is faster and privacy-respecting.

```bash
sudo networksetup -setdnsservers Wi-Fi 1.1.1.1 1.0.0.1
sudo dscacheutil -flushcache; sudo killall -HUP mDNSResponder
```

**Verify:**
```bash
dig google.com | grep SERVER
# Expected: SERVER: 1.1.1.1#53(1.1.1.1)
networksetup -getDNSServers Wi-Fi
# Expected: 1.1.1.1 / 1.0.0.1
```

**To revert:**
```bash
sudo networksetup -setdnsservers Wi-Fi "Empty"
```

---

### 2. ECN (Explicit Congestion Notification) — enabled

**Why:** Allows routers to signal congestion without dropping packets, reducing latency under load.

**Note:** `net.inet.tcp.ecn_negotiate` does not exist on this macOS version — only `ecn_initiate_out` applies.

```bash
sudo sysctl -w net.inet.tcp.ecn_initiate_out=1
```

**Persisted in `/etc/sysctl.conf`:**
```
net.inet.tcp.ecn_initiate_out=1
```

**Verify:**
```bash
sysctl net.inet.tcp.ecn_initiate_out
# Expected: net.inet.tcp.ecn_initiate_out: 1

cat /etc/sysctl.conf
```

**Caveat:** End-to-end ECN requires router support. The CenturyLink modem does not negotiate ECN back (`ECN Disabled: 100%` in networkQuality output), so this setting has no observable effect until the router is replaced or accessed.

---

## Post-Optimization Results

| Metric | Value |
|--------|-------|
| Download | 208 Mbps |
| Upload | 45 Mbps |
| Responsiveness (RPM) | 124 RPM / 481ms |
| Idle Latency | 53ms / 1128 RPM |
| ECN | Disabled (router doesn't negotiate) |

**Net result:** No meaningful improvement in responsiveness. Throughput unchanged.

---

## Root Cause — Not Fixable from Mac

**Bufferbloat at the ISP modem/router.** RPM degrades from ~550 at 1-2 flows to ~129 at 8 flows — classic queue bloat. The bottleneck is hardware in the CenturyLink modem, not the Mac.

**Fix requires one of:**
- Router admin access to enable SQM/fq_codel (CenturyLink modem likely unsupported)
- BYO modem with bufferbloat management
- 6GHz band (reduces interference variable but does not fix bufferbloat)

---

## Untried — 6GHz Band

The router broadcasts a 6GHz network (ch 37, 160MHz, WPA3) visible in scan. Connecting would provide:
- Less neighbor interference (6GHz still sparse in most areas)
- 160MHz channel vs current 80MHz
- Full Wi-Fi 7 throughput

**Blocked:** No router admin access to separate the 6GHz SSID from band steering. macOS selected 5GHz automatically on reconnect.

**To verify current band:**
```bash
system_profiler SPAirPortDataType | grep -A5 "Current Network Information" | head -8
# Look for: Channel: XX (6GHz, 160MHz)
```

---

## Diagnostic Commands (re-run anytime)

```bash
# Full quality test
networkQuality -v

# DNS check
dig google.com | grep SERVER

# Wi-Fi signal + band
system_profiler SPAirPortDataType | grep -A8 "Current Network Information" | head -10

# MTU path test (1464 byte payload = 1500 MTU, no fragmentation)
ping -c 3 -D -s 1464 8.8.8.8

# DNS latency comparison
for dns in 192.168.0.1 1.1.1.1 8.8.8.8 9.9.9.9; do
  t=$(dig @$dns google.com +time=2 +tries=1 | grep "Query time" | awk '{print $4}')
  echo "$dns: ${t}ms"
done

# ECN status
sysctl net.inet.tcp.ecn_initiate_out

# Bandwidth hogs
nettop -P -l 1 2>/dev/null | head -20
```
