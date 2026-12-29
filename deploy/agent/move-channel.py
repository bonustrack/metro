import http.client
import json
import os
import re
import sys
import urllib.parse

ROOT = '/srv/agents'
CONNECTORS = {'discord-bot': ('mcp.discord.piston.box', 'token')}
CALLBACK = 'https://api.metro.box/api/connectors/callback?'


def stop(text):
    print(text, file=sys.stderr)
    sys.exit(1)


def token_of(agent, station, key):
    try:
        with open(f'{ROOT}/{agent}/metro/.metro/agents/agent.json') as file:
            stations = json.load(file)['stations']
    except Exception as error:
        stop(f'Could not read the channels of {agent} ({type(error).__name__}).')
    found = [one['config'][key] for one in stations if one.get('station') == station and one.get('config', {}).get(key)]
    if len(found) != 1:
        stop(f'{agent} has {len(found)} {station} channels, and this needs exactly one.')
    return found[0]


def call(host, method, path, headers, body=None):
    connection = http.client.HTTPSConnection(host, timeout=20)
    try:
        connection.request(method, path, body, {'user-agent': 'move-channel', **headers})
        answer = connection.getresponse()
        return answer.status, answer.headers, answer.read(200_000).decode('utf-8', 'replace')
    except Exception as error:
        stop(f'The connector did not answer ({type(error).__name__}).')
    finally:
        connection.close()


def main(agent, station, address):
    if station not in CONNECTORS:
        stop(f'There is no connector for {station} yet.')
    host, key = CONNECTORS[station]
    url = urllib.parse.urlsplit(address.strip())
    if url.scheme != 'https' or url.netloc != host or url.path != '/authorize':
        stop(f'That is not the sign-in page of https://{host}. Copy its whole address again.')
    token = token_of(agent, station, key)
    status, headers, page = call(host, 'GET', f'{url.path}?{url.query}', {})
    ticket = re.search(r'name="id" value="([^"]+)"', page)
    cookie = (headers.get('set-cookie') or '').split(';')[0]
    if status != 200 or ticket is None or not cookie:
        stop(f'The sign-in page did not open (HTTP {status}). Start again from Metro.')
    form = urllib.parse.urlencode({'id': ticket.group(1), 'token': token})
    status, headers, page = call(host, 'POST', '/authorize', {'cookie': cookie, 'content-type': 'application/x-www-form-urlencoded'}, form)
    back = headers.get('location') or ''
    if status != 302 or not back.startswith(CALLBACK):
        problem = re.search(r'role="alert">([^<]+)<', page)
        stop(problem.group(1) if problem else f'The connector refused the sign-in (HTTP {status}).')
    print(back)


main(sys.argv[1], sys.argv[2], os.environ.get('address', ''))
