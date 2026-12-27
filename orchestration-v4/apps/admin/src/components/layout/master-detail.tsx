import type { ElementType, ReactNode } from 'react';

// 관리 화면 공용 마스터-디테일 셸 (ADR-0037 §I) — 좌: 목록/검색 패널, 우: 인라인 상세.
// roles·users·permissions·tenants·groups·platform-grants·menus가 공유(프레임 중복 제거).
// 좌/우 내부 내용은 각 화면이 left·right로 주입한다.
export function MasterDetail({
  icon: Icon,
  title,
  left,
  right,
  leftWidth = 'w-72',
}: {
  icon: ElementType;
  title: string;
  left: ReactNode;
  right: ReactNode;
  leftWidth?: string;
}) {
  return (
    <div className='p-6'>
      <div className='mb-4 flex items-center gap-2'>
        <Icon className='size-5' />
        <h1 className='text-xl font-semibold'>{title}</h1>
      </div>

      <div className='flex h-[calc(100svh-11rem)] overflow-hidden rounded-xl border bg-card'>
        <div className={`flex ${leftWidth} shrink-0 flex-col border-r`}>{left}</div>
        <div className='min-w-0 flex-1'>{right}</div>
      </div>
    </div>
  );
}
