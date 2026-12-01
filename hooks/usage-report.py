#!/usr/bin/env python3
# =============================================================================
# usage-report.py - Claude Code transcripts -> Agent Office token usage
#
# Reads the local session transcripts (~/.claude/projects/**/*.jsonl, and each
# session's subagents/ folder), adds up message.usage per WIB day, agent,
# model and session, and POSTs the totals to the office (POST /usage/ingest).
#
# What leaves the machine, per row, and nothing else:
#   date (YYYY-MM-DD, Asia/Jakarta), repo (the folder NAME only), agent (the
#   subagent type or "main"), model id, input / output / cacheRead /
#   cacheWrite token counts, and session (sha256 of the session id, cut to
#   16 hex). The repo label is the folder name of the GIT ROOT above the
#   session's cwd; with no git root it is "lainnya" (a client folder's name
#   is never sent). Only transcripts under ~/.claude/projects are read.
#   No message text, prompt, path, file name or tool content is ever
#   kept in memory past the line being read, let alone sent.
#
# Totals are CUMULATIVE for the day, so sending again is harmless (the server
# keeps the larger value). A message that streams over several transcript
# lines is counted once (message.id / requestId, the last/largest usage).
#
# Modes
#   hook (default, stdin = a Claude Code hook payload): reads that session's
#       transcript and sends. Register it for Stop, SubagentStop, SessionEnd.
#       It forks and returns at once, so it never delays the session, and it
#       exits 0 whatever happens, printing nothing.
#   --all [--days N]: every transcript changed in the last N days (default 2),
#       for a first backfill or a cron job.
#   --dry-run: print the rows as JSON instead of sending (numbers and labels).
#   --sync: do not fork (tests).
#
# Environment (names only; the token is never printed or logged)
#   AGENT_OFFICE_TOKEN        hex token (or ~/.agent-office/auth-token)
#   AGENT_OFFICE_USAGE_URL    full URL of /usage/ingest; else the base URL in
#                             ~/.agent-office/server-url; else
#                             http://127.0.0.1:${AGENT_OFFICE_PORT:-3334}
#   AGENT_OFFICE_REPO_ALLOWLIST   optional repo names (comma separated): only these
#                             may be sent by name, every other repo is "lainnya"
#   AGENT_OFFICE_SENSITIVE_REPOS  extra repo names (comma separated) reported
#                             as "private"; Private-Vault always is
#   AGENT_OFFICE_HOME, CLAUDE_CONFIG_DIR   as elsewhere
# =============================================================================
import glob, hashlib, json, os, re, sys, time
from datetime import datetime, timedelta, timezone

WIB = timezone(timedelta(hours=7))
MAX_FILE_BYTES = 200 * 1024 * 1024
CHUNK = 400
LABEL_BAD = re.compile(r'[^A-Za-z0-9._:-]+')


def sensitive_names():
    names = ['private-vault'] + os.environ.get('AGENT_OFFICE_SENSITIVE_REPOS', '').split(',')
    return {re.sub(r'[\s_]+', '-', n.strip().lower()) for n in names if n.strip()}


def label(value, fallback='lainnya'):
    s = LABEL_BAD.sub('-', str(value or '')).strip('-.')[:64].strip('-.')
    return s or fallback


_HOME_LIKE = re.compile(r'^(/home|/Users|/root)(/[^/]+)?$|^[A-Za-z]:/Users(/[^/]+)?$|^[A-Za-z]:$')


def repo_name(cwd, cache):
    """The label for a line's cwd: the folder NAME of the git root above it, and
    nothing else. No git root found (a client folder, a subfolder of a data
    directory, a Windows path this machine cannot inspect) -> "lainnya". The
    name of the cwd folder itself is never sent. A git root that is a home
    folder is not a repo name either. AGENT_OFFICE_REPO_ALLOWLIST (comma
    separated), when set, limits the names that may leave the machine."""
    if not isinstance(cwd, str) or not cwd:
        return 'lainnya'
    if cwd in cache:
        return cache[cwd]
    p = cwd.replace('\\', '/').rstrip('/') or '/'
    if '/.claude/worktrees/' in p:
        p = p.split('/.claude/worktrees/', 1)[0]
    home = os.path.expanduser('~').replace('\\', '/').rstrip('/')
    name = ''
    probe = p
    while probe and probe not in ('/', '.'):
        try:
            if os.path.exists(os.path.join(probe, '.git')):
                if probe != home and not _HOME_LIKE.match(probe):
                    name = os.path.basename(probe)
                break
        except Exception:
            break
        parent = os.path.dirname(probe)
        if parent == probe:
            break
        probe = parent
    allow = {x.strip().lower() for x in os.environ.get('AGENT_OFFICE_REPO_ALLOWLIST', '').split(',') if x.strip()}
    if name and allow and name.lower() not in allow:
        name = ''
    cache[cwd] = label(name)
    return cache[cwd]


def parse_ts(ts):
    try:
        return datetime.fromisoformat(ts.replace('Z', '+00:00')).astimezone(WIB).strftime('%Y-%m-%d')
    except Exception:
        return None


def num(v):
    return v if isinstance(v, int) and not isinstance(v, bool) and v >= 0 else 0


def inside(path, base):
    # True when path, symlinks resolved, is under base (also resolved)
    try:
        rp, rb = os.path.realpath(path), os.path.realpath(base)
        return rp == rb or rp.startswith(rb.rstrip(os.sep) + os.sep)
    except Exception:
        return False


def read_meta_agent(path):
    # subagents/agent-<id>.meta.json: only the agent type is read
    try:
        meta = path[:-len('.jsonl')] + '.meta.json'
        if not inside(meta, projects_dir()):
            return None
        with open(meta, encoding='utf-8') as f:
            return label(json.load(f).get('agentType'), 'subagent')
    except Exception:
        return None


def parse_transcript(path, session_hint, sidechain_file):
    """Totals per (date, agent, model) for one jsonl file.
    Returns (session id or None, {key: [in, out, cr, cw]}, repo-by-key)."""
    msgs = {}  # dedup key -> (date, agent, model, repo, [in,out,cr,cw]) largest seen
    session = None
    file_agent = read_meta_agent(path) if sidechain_file else None
    cache = {}
    with open(path, encoding='utf-8', errors='replace') as f:
        for line in f:
            if '"usage"' not in line:
                continue
            try:
                d = json.loads(line)
            except Exception:
                continue
            if not isinstance(d, dict) or d.get('type') != 'assistant':
                continue
            m = d.get('message')
            if not isinstance(m, dict) or not isinstance(m.get('usage'), dict):
                continue
            model = m.get('model')
            if not isinstance(model, str) or model.startswith('<'):
                continue
            date = parse_ts(d.get('timestamp'))
            if not date:
                continue
            u = m['usage']
            vals = [num(u.get('input_tokens')), num(u.get('output_tokens')),
                    num(u.get('cache_read_input_tokens')), num(u.get('cache_creation_input_tokens'))]
            if not any(vals):
                continue
            if session is None and isinstance(d.get('sessionId'), str):
                session = d['sessionId']
            side = bool(d.get('isSidechain')) or sidechain_file
            if side:
                agent = label(d.get('attributionAgent'), '') or file_agent or 'subagent'
            else:
                agent = 'main'
            key = m.get('id') or d.get('requestId') or d.get('uuid')
            if not isinstance(key, str):
                continue
            key = (key, d.get('requestId') if isinstance(d.get('requestId'), str) else '')
            repo = repo_name(d.get('cwd'), cache)
            old = msgs.get(key)
            if old:
                vals = [max(a, b) for a, b in zip(old[4], vals)]
            msgs[key] = (date, agent, label(model, 'unknown'), repo, vals)
    out = {}
    for date, agent, model, repo, vals in msgs.values():
        k = (date, agent, model)
        cur = out.setdefault(k, [[0, 0, 0, 0], repo])
        cur[0] = [a + b for a, b in zip(cur[0], vals)]
        cur[1] = repo
    return session or session_hint, out


def transcript_files(main_path):
    files = [(main_path, False)]
    sub = main_path[:-len('.jsonl')] + os.sep + 'subagents'
    if os.path.isdir(sub):
        files += [(p, True) for p in sorted(glob.glob(os.path.join(sub, 'agent-*.jsonl'))) if inside(p, projects_dir())]
    return files


def rows_for(main_path, sensitive):
    hint = os.path.basename(main_path)[:-len('.jsonl')]
    acc = {}
    sess = None
    for path, side in transcript_files(main_path):
        try:
            if os.path.getsize(path) > MAX_FILE_BYTES:
                continue
            s, totals = parse_transcript(path, hint, side)[0:2]
        except Exception:
            continue
        sess = sess or s
        for (date, agent, model), (vals, repo) in totals.items():
            cur = acc.setdefault((date, agent, model), [[0, 0, 0, 0], repo])
            cur[0] = [a + b for a, b in zip(cur[0], vals)]
            cur[1] = repo
    sid = hashlib.sha256(str(sess or hint)[:200].encode()).hexdigest()[:16]
    rows = []
    today = datetime.now(WIB).date()
    oldest = (today - timedelta(days=400)).isoformat()
    newest = (today + timedelta(days=1)).isoformat()
    for (date, agent, model), (v, repo) in sorted(acc.items()):
        if date < oldest or date > newest:
            continue  # the server would refuse the whole chunk for one such row
        hide = re.sub(r'[\s_]+', '-', repo.lower()) in sensitive
        rows.append({'date': date, 'repo': 'private' if hide else repo, 'agent': agent, 'model': model,
                     'input': v[0], 'output': v[1], 'cacheRead': v[2], 'cacheWrite': v[3], 'session': sid})
    return rows


def office_home():
    return os.environ.get('AGENT_OFFICE_HOME') or os.path.join(os.path.expanduser('~'), '.agent-office')


def read_first_line(path):
    try:
        with open(path, encoding='utf-8') as f:
            return f.readline().strip()
    except Exception:
        return ''


def endpoint():
    url = os.environ.get('AGENT_OFFICE_USAGE_URL', '').strip()
    if not url:
        base = read_first_line(os.path.join(office_home(), 'server-url'))
        if base.startswith('https://'):
            url = base.rstrip('/') + '/usage/ingest'
    if not url:
        url = 'http://127.0.0.1:%s/usage/ingest' % (os.environ.get('AGENT_OFFICE_PORT') or '3334')
    return url


def token():
    t = os.environ.get('AGENT_OFFICE_TOKEN', '').strip()
    if not re.fullmatch(r'[0-9a-f]{32,128}', t):
        t = read_first_line(os.path.join(office_home(), 'auth-token'))
    return t if re.fullmatch(r'[0-9a-f]{32,128}', t) else ''


def post(rows):
    import urllib.request
    url, tok = endpoint(), token()
    if not tok or not url.startswith(('http://', 'https://')):
        return
    timeout = 5 if url.startswith('https://') else 2

    class NoRedirect(urllib.request.HTTPRedirectHandler):
        # The bearer token must never follow a redirect to another host
        def redirect_request(self, *a, **k):
            return None
    opener = urllib.request.build_opener(NoRedirect)
    for i in range(0, len(rows), CHUNK):
        body = json.dumps({'rows': rows[i:i + CHUNK]}).encode()
        req = urllib.request.Request(url, data=body, method='POST', headers={
            'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok})
        opener.open(req, timeout=timeout).read(0)


def state_path():
    return os.path.join(office_home(), 'usage-sent.json')


def unsent(rows):
    # Rows already sent with the same numbers are skipped (numbers only on disk)
    try:
        with open(state_path(), encoding='utf-8') as f:
            seen = json.load(f)
    except Exception:
        seen = {}
    out = []
    for r in rows:
        k = '|'.join((r['session'], r['date'], r['agent'], r['model']))
        sig = [r['input'], r['output'], r['cacheRead'], r['cacheWrite']]
        if seen.get(k) != sig:
            out.append(r)
    return out, seen


def remember(rows, seen):
    try:
        for r in rows:
            seen['|'.join((r['session'], r['date'], r['agent'], r['model']))] = [r['input'], r['output'], r['cacheRead'], r['cacheWrite']]
        keep = sorted(seen)[-5000:]
        os.makedirs(office_home(), exist_ok=True)
        tmp = state_path() + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump({k: seen[k] for k in keep}, f)
        os.replace(tmp, state_path())
    except Exception:
        pass


def send(rows):
    if not rows:
        return
    todo, seen = unsent(rows)
    if not todo:
        return
    post(todo)
    remember(todo, seen)


def projects_dir():
    return os.path.join(os.environ.get('CLAUDE_CONFIG_DIR') or os.path.join(os.path.expanduser('~'), '.claude'), 'projects')


def main(argv):
    sensitive = sensitive_names()
    sync = '--sync' in argv
    dry = '--dry-run' in argv
    if '--all' in argv:
        days = 2
        if '--days' in argv:
            try:
                days = max(1, min(90, int(argv[argv.index('--days') + 1])))
            except Exception:
                pass
        cutoff = time.time() - days * 86400
        rows = []
        for p in glob.glob(os.path.join(projects_dir(), '*', '*.jsonl')):
            try:
                if inside(p, projects_dir()) and os.path.getmtime(p) >= cutoff:
                    rows += rows_for(p, sensitive)
            except Exception:
                pass
    else:
        try:
            payload = json.loads(sys.stdin.read() or '{}')
            path = payload.get('transcript_path')
        except Exception:
            return
        if not isinstance(path, str) or not path.endswith('.jsonl') or not inside(path, projects_dir()) or not os.path.isfile(path):
            return
        if not dry and not sync and not hasattr(os, 'fork'):
            # No fork (Windows): run a detached copy of this script and return
            try:
                import subprocess
                flags = getattr(subprocess, 'DETACHED_PROCESS', 0) | getattr(subprocess, 'CREATE_NEW_PROCESS_GROUP', 0)
                child = subprocess.Popen([sys.executable, '-I', os.path.abspath(__file__), '--sync'], stdin=subprocess.PIPE,
                                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags)
                child.stdin.write(json.dumps({'transcript_path': path}).encode())
                child.stdin.close()
            except Exception:
                pass
            return
        if not dry and not sync:
            # The session must not wait for the parse or the network
            if os.fork() != 0:
                return
            try:
                os.setsid()
                devnull = os.open(os.devnull, os.O_RDWR)
                for fd in (0, 1, 2):
                    os.dup2(devnull, fd)
            except Exception:
                pass
        rows = rows_for(path, sensitive)
    if dry:
        print(json.dumps({'rows': rows}))
    else:
        send(rows)


if __name__ == '__main__':
    code = 0
    try:
        main(sys.argv[1:])
    except BaseException:
        pass
    finally:
        # Silent by design: a hook never prints or fails the session
        try:
            sys.stdout.flush()
        except Exception:
            pass
    os._exit(code)
