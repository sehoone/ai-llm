'use client';

import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { artifactApi } from '@/api/artifacts';
import { SandboxFrame } from '@/components/artifacts/sandbox-frame';
import { Markdown } from '@/components/markdown';

type DataRecord = Record<string, unknown>;

/** 이미지 아티팩트(샌드박스 플롯 등 — ADR-0037). content는 MinIO 키라 쓸 수 없다.
 *  - `src`(공개 raw URL): 미인증이라 그대로 `<img src>`로 렌더.
 *  - `artifactId`+`version`(인증 경로): raw 엔드포인트에서 Bearer로 바이트를 받아 object URL로 렌더.
 *  id가 아직 없으면(영속 전) 로딩 표시. */
function ImageArtifact({
  src,
  artifactId,
  version,
  alt,
}: {
  src?: string;
  artifactId?: string;
  version?: number;
  alt: string;
}) {
  const [url, setUrl] = React.useState<string | null>(src ?? null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (src) {
      setUrl(src); // 공개 직접 URL — fetch 불필요.
      return;
    }
    if (!artifactId || version == null) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    setFailed(false);
    artifactApi
      .getRawUrl(artifactId, version)
      .then((u) => {
        if (cancelled) {
          URL.revokeObjectURL(u);
          return;
        }
        objectUrl = u;
        setUrl(u);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src, artifactId, version]);

  if (failed) {
    return (
      <div className='flex h-full items-center justify-center p-4 text-sm text-muted-foreground'>
        이미지를 불러오지 못했습니다.
      </div>
    );
  }
  if (!url) {
    return (
      <div className='flex h-full items-center justify-center p-4 text-muted-foreground'>
        <Loader2 className='size-5 animate-spin' />
      </div>
    );
  }
  return (
    <div className='flex h-full items-center justify-center overflow-auto bg-[#0d1117] p-4'>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={alt} className='max-h-full max-w-full object-contain' />
    </div>
  );
}

// 샌드박스 iframe에서 실행/렌더하는 타입 (allow-scripts + CSP 잠금).
const SANDBOXED = new Set([
  'text/html',
  'application/vnd.react',
  'image/svg+xml',
  'application/vnd.mermaid',
]);

function SourceView({ content, note }: { content: string; note?: string }) {
  return (
    <div className='h-full overflow-auto bg-[#0d1117] p-4'>
      {note && <div className='mb-2 text-xs text-zinc-400'>{note}</div>}
      <pre className='overflow-x-auto'>
        <code className='font-mono text-sm leading-relaxed text-zinc-100'>
          {content}
        </code>
      </pre>
    </div>
  );
}

export function ArtifactRenderer({
  type,
  content,
  complete = true,
  artifactId,
  version,
  title,
  imageSrc,
  dataGet,
  dataSet,
}: {
  type: string;
  content: string;
  complete?: boolean;
  artifactId?: string;
  version?: number;
  title?: string;
  imageSrc?: string; // 공개(미인증) image/* 직접 URL — 있으면 인증 fetch 대신 사용.
  dataGet?: () => Promise<DataRecord>;
  dataSet?: (data: DataRecord) => Promise<void>;
}) {
  // 이미지(image/*): content가 아니라 raw 엔드포인트의 바이트를 렌더 (ADR-0037).
  if (type.startsWith('image/')) {
    return (
      <ImageArtifact
        src={imageSrc}
        artifactId={artifactId}
        version={version}
        alt={title || '코드 실행 결과'}
      />
    );
  }

  if (type === 'text/markdown') {
    return (
      <div className='h-full overflow-auto p-4'>
        <Markdown content={content} />
      </div>
    );
  }

  if (SANDBOXED.has(type)) {
    // 스트리밍 중에는 소스를 보여주고(부분 코드 실행 방지), 완료 후 샌드박스에서 실행.
    if (!complete) return <SourceView content={content} note='생성 중…' />;
    return (
      <SandboxFrame
        type={type}
        content={content}
        dataGet={dataGet}
        dataSet={dataSet}
      />
    );
  }

  // application/vnd.code · 기타 → 실행하지 않고 소스 표시.
  return <SourceView content={content} />;
}
