#!/usr/bin/env python3
"""Exercise the real self-contained sidecar, independent of Tauri and an installed .NET runtime."""
import argparse
import json
import os
from pathlib import Path
import queue
import secrets
import sqlite3
import subprocess
import tempfile
import threading
import urllib.error
import urllib.request
from contextlib import closing


class Backend:
    def __init__(self, executable, resources, directory, bootstrap, **extra):
        env = {**os.environ, 'LUMINA_DATA_DIR': str(directory), 'DOTNET_ROOT': str(directory / 'no-runtime'),
               'DOTNET_MULTILEVEL_LOOKUP': '0', 'DOTNET_BUNDLE_EXTRACT_BASE_DIR': str(directory / 'extract'),
               'ASPNETCORE_ENVIRONMENT': 'Production', 'DOTNET_ENVIRONMENT': 'Production'}
        for name in ['LUMINA_JWT_KEY', 'LUMINA_SETUP_SECRET', 'LUMINA_RECOVER_SNAPSHOT', 'LUMINA_RETRY_UPGRADE']:
            env.pop(name, None)
        env.update(extra)
        self.process = subprocess.Popen([str(executable), '--desktop-managed', '--contentRoot', str(resources)],
                                        cwd=directory, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=subprocess.STDOUT, text=True, bufsize=1)
        self.messages = queue.Queue()
        self.output = []
        self.bootstrap = bootstrap.copy()
        self.url = None
        def read():
            for line in self.process.stdout:
                self.output.append(line)
                if line.startswith('LUMINA_DESKTOP '):
                    self.messages.put(json.loads(line.removeprefix('LUMINA_DESKTOP ')))
            self.messages.put({'state': 'exited'})
        threading.Thread(target=read, daemon=True).start()
        self.process.stdin.write(json.dumps(bootstrap) + '\n')
        self.process.stdin.flush()

    def ready(self):
        message = self.messages.get(timeout=120)
        assert message['state'] == 'ready', ''.join(self.output)[-4000:]
        assert message['url'].startswith('http://127.0.0.1:')
        assert message['apiVersion'] == 1
        self.url = message['url']
        return message

    def request(self, path, body=None, secret=True, token=None, origin=None, method=None):
        headers = {'Content-Type': 'application/json', 'X-Lumina-Client': 'desktop'}
        if secret: headers['X-Lumina-Local-Secret'] = self.bootstrap['transportSecret']
        if token: headers['Authorization'] = 'Bearer ' + token
        if origin: headers['Origin'] = origin
        request = urllib.request.Request(self.url + path, data=json.dumps(body).encode() if body is not None else None, headers=headers, method=method)
        try:
            response = urllib.request.urlopen(request, timeout=15)
        except urllib.error.HTTPError as error:
            response = error
        raw = response.read()
        return response.status, json.loads(raw) if raw else None, response.headers

    def stop(self, snapshot=False, eof=False):
        if self.process.poll() is None:
            if not eof:
                self.process.stdin.write('snapshot-stop\n' if snapshot else 'stop\n')
                self.process.stdin.flush()
            self.process.stdin.close()
        assert self.process.wait(timeout=90) == 0, ''.join(self.output)[-4000:]
        if snapshot:
            message = self.messages.get(timeout=5)
            assert message['state'] == 'stopped' and message.get('snapshot')
            return message['snapshot']

    def cleanup(self):
        if self.process.poll() is None:
            self.process.kill()
            self.process.wait(timeout=10)
        combined = ''.join(self.output)
        for name in ['jwtKey', 'transportSecret', 'setupSecret', 'recoveryKey']:
            assert self.bootstrap[name] not in combined, f'{name} leaked into process output'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('executable', type=Path)
    parser.add_argument('resources', type=Path)
    args = parser.parse_args()
    executable, resources = args.executable.resolve(), args.resources.resolve()
    processes = []
    with tempfile.TemporaryDirectory(prefix='lumina-desktop-') as temporary:
        directory = Path(temporary)
        bootstrap = {name: secrets.token_hex(32) for name in ['jwtKey', 'transportSecret', 'setupSecret', 'recoveryKey']}
        bootstrap['vaultId'] = secrets.token_hex(16)
        def launch(**extra):
            backend = Backend(executable, resources, directory, bootstrap, **extra)
            processes.append(backend)
            return backend
        try:
            backend = launch()
            backend.ready()
            assert backend.request('/internal/health')[0] == 200
            assert backend.request('/api/auth/status', secret=False)[0] == 403
            assert backend.request('/api/health')[0] == 401  # transport secret never replaces user authentication
            assert backend.request('/api/system/compatibility')[1]['minimumClientApi'] == 1
            assert backend.request('/api/auth/status', origin='http://tauri.localhost')[2].get('Access-Control-Allow-Origin') == 'http://tauri.localhost'
            assert backend.request('/api/auth/status', origin='https://untrusted.example')[2].get('Access-Control-Allow-Origin') is None
            second = launch()
            assert second.process.wait(timeout=15) != 0  # exclusive vault ownership
            assert backend.request('/internal/health')[0] == 200
            user = {'username': 'desktop-test', 'password': 'DesktopSmoke!123456'}
            assert backend.request('/api/auth/register', user)[0] == 400
            status, auth, _ = backend.request('/api/auth/register', {**user, 'setupSecret': bootstrap['setupSecret']})
            assert status == 200, (status, auth)
            token = auth['token']
            assert backend.request('/api/health', token=token)[0] == 200
            uploads = directory / 'uploads'
            uploads.mkdir(exist_ok=True)
            (uploads / 'before.txt').write_text('snapshot attachment')
            snapshot = backend.stop(snapshot=True)
            assert (directory / 'recovery' / snapshot).stat().st_size > 100
            # A different ephemeral port/transport secret does not change the persistent auth identity.
            bootstrap['transportSecret'] = secrets.token_hex(32)
            restarted = launch()
            restarted.ready()
            assert restarted.request('/api/health', token=token)[0] == 200
            restarted.stop(eof=True)  # parent crash closes the inherited control pipe
            (directory / '.desktop-upgrade-pending').write_text('interrupted')
            failed = launch()
            assert failed.messages.get(timeout=30)['state'] == 'failed'
            assert failed.process.wait(timeout=15) != 0
            retried = launch(LUMINA_RETRY_UPGRADE='1')
            retried.ready()
            retried.stop()
            assert not (directory / '.desktop-upgrade-pending').exists()
            # An unknown migration must be refused without modifying the vault.
            with closing(sqlite3.connect(directory / 'luminavault.db')) as db:
                with db:
                    db.execute(
                        'INSERT INTO __EFMigrationsHistory VALUES (?, ?)',
                        ('99999999999999_FutureSchema', '99.0')
                    )
            incompatible = launch()
            assert incompatible.messages.get(timeout=30)['state'] == 'failed'
            assert incompatible.process.wait(timeout=15) != 0
            (uploads / 'after.txt').write_text('must disappear on explicit restore')
            restored = launch(LUMINA_RECOVER_SNAPSHOT=snapshot)
            restored.ready()
            assert (uploads / 'before.txt').read_text() == 'snapshot attachment'
            assert not (uploads / 'after.txt').exists()
            assert restored.request('/api/health', token=token)[0] == 401  # restore revokes sessions
            assert restored.request('/api/auth/login', user)[0] == 200
            restored.stop()
            # Unregistered vault snapshots also pass checksum/SQLite verification.
            empty_dir = directory / 'empty'
            empty_dir.mkdir()
            empty = Backend(executable, resources, empty_dir, bootstrap)
            processes.append(empty)
            empty.ready()
            empty.stop(snapshot=True)
            print('Desktop smoke passed: standalone startup, private transport, CORS, vault lock, registration, encrypted snapshots, restart, EOF shutdown, interrupted migration, newer-schema refusal and explicit recovery.')
        finally:
            for process in processes: process.cleanup()


if __name__ == '__main__':
    main()
