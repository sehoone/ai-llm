#!/usr/bin/env node
// 로컬 env 부트스트랩 — deploy/environments/local 의 api.env·compose.env 가 없으면
// 같은 폴더의 *.example 에서 복사한다(멱등: 이미 있으면 건드리지 않음).
//
// 목적: 새 Orca 워크스페이스(별도 worktree/clone)에서도 local env가 자동 준비되게 한다.
//   실파일(api.env·compose.env)은 gitignore라 워크스페이스 간 따라오지 않지만,
//   local *.example 에는 바로 쓸 수 있는 더미값이 커밋돼 있으므로(ADR-0018) 복사만 하면 된다.
// SessionStart hook(.claude/settings.json)에서 호출된다. node는 프론트 앱 전제라 항상 있다.
//
// CWD 비의존: 경로는 이 스크립트 위치 기준으로 해석한다.

import { copyFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const localDir = join(here, '..', 'deploy', 'environments', 'local');

for (const name of ['api.env', 'compose.env']) {
  const real = join(localDir, name);
  const example = `${real}.example`;
  if (existsSync(real)) continue;
  if (!existsSync(example)) continue;
  copyFileSync(example, real);
  console.log(`[bootstrap-local-env] ${name} created from ${name}.example`);
}
