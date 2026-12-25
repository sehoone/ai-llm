import { useEffect, useState } from 'react';
import {
  dashboardApi,
  type DashboardSummary,
  type KpiCard,
} from '@/api/dashboard';
import { logger } from '@/lib/logger';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { ConfigDrawer } from '@/components/config-drawer';
import { Header } from '@/components/layout/header';
import { Main } from '@/components/layout/main';
import { ProfileDropdown } from '@/components/profile-dropdown';
import { ThemeSwitch } from '@/components/theme-switch';
import { DistributionCard } from './components/distribution';
import { Overview } from './components/overview';
import { RecentActivity } from './components/recent-activity';

function formatDelta(delta: number | null | undefined): string | null {
  if (delta === null || delta === undefined) return null;
  const sign = delta > 0 ? '+' : '';
  return `${sign}${delta.toLocaleString()} (전 기간 대비)`;
}

function KpiCardView({ kpi }: { kpi: KpiCard }) {
  const delta = formatDelta(kpi.delta);
  const deltaClass =
    kpi.delta && kpi.delta > 0
      ? 'text-emerald-600'
      : kpi.delta && kpi.delta < 0
        ? 'text-rose-600'
        : 'text-muted-foreground';
  return (
    <Card>
      <CardHeader className='pb-2'>
        <CardTitle className='text-sm font-medium text-muted-foreground'>
          {kpi.label}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className='text-2xl font-bold tabular-nums'>
          {kpi.value.toLocaleString()}
        </div>
        <p className={`text-xs ${deltaClass}`}>
          {delta ?? kpi.sublabel ?? ' '}
        </p>
        {delta && kpi.sublabel ? (
          <p className='text-xs text-muted-foreground'>{kpi.sublabel}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function Dashboard() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    dashboardApi
      .summary(30)
      .then((data) => {
        if (active) setSummary(data);
      })
      .catch((e) =>
        logger.error('Failed to load dashboard summary', e as Error)
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <>
      {/* ===== Top Heading ===== */}
      <Header>
        <div className='ms-auto flex items-center space-x-4'>
          <ThemeSwitch />
          <ConfigDrawer />
          <ProfileDropdown />
        </div>
      </Header>

      {/* ===== Main ===== */}
      <Main>
        <div className='mb-4 flex items-center justify-between space-y-2'>
          <div>
            <h1 className='text-2xl font-bold tracking-tight'>Dashboard</h1>
            <p className='text-sm text-muted-foreground'>
              플랫폼 운영 현황 (최근 {summary?.rangeDays ?? 30}일)
            </p>
          </div>
        </div>

        {loading ? (
          <p className='text-sm text-muted-foreground'>불러오는 중…</p>
        ) : !summary ? (
          <p className='text-sm text-muted-foreground'>
            데이터를 불러오지 못했습니다.
          </p>
        ) : (
          <div className='space-y-4'>
            {/* ① KPI 카드 */}
            <div className='grid gap-4 sm:grid-cols-2 lg:grid-cols-4'>
              {summary.kpis.map((kpi) => (
                <KpiCardView key={kpi.key} kpi={kpi} />
              ))}
            </div>

            {/* ② 사용량 추이 + ③ 최근 활동 */}
            <div className='grid grid-cols-1 gap-4 lg:grid-cols-7'>
              <Card className='col-span-1 lg:col-span-4'>
                <CardHeader>
                  <CardTitle>사용량 추이</CardTitle>
                  <CardDescription>일별 대화·메시지 건수</CardDescription>
                </CardHeader>
                <CardContent className='ps-2'>
                  <Overview data={summary.usageTrend} />
                </CardContent>
              </Card>
              <Card className='col-span-1 lg:col-span-3'>
                <CardHeader>
                  <CardTitle>최근 활동</CardTitle>
                  <CardDescription>
                    대화·회의·워크플로우 최신 항목
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <RecentActivity items={summary.recent} />
                </CardContent>
              </Card>
            </div>

            {/* ④ 상태/분포 패널 */}
            <div className='grid gap-4 sm:grid-cols-2 lg:grid-cols-3'>
              <DistributionCard
                title='LLM Provider'
                description='등록된 리소스 기준'
                rows={summary.providers.map((p) => ({
                  label: p.label,
                  count: p.count,
                }))}
              />
              <DistributionCard
                title='회의록 파이프라인'
                description='상태별 건수'
                rows={summary.meetings.map((s) => ({
                  label: s.status,
                  count: s.count,
                }))}
              />
              <DistributionCard
                title='사용자 역할 분포'
                description='권한 거버넌스'
                rows={summary.userRoles.map((r) => ({
                  label: r.label,
                  count: r.count,
                }))}
              />
              <DistributionCard
                title='대화량 Top 사용자'
                description='세션 수 상위'
                rows={summary.topUsers.map((u) => ({
                  label: u.label,
                  count: u.count,
                }))}
              />
              <DistributionCard
                title='메시지 완료 상태'
                description='complete vs aborted (중단율)'
                rows={summary.messageStatus.map((s) => ({
                  label: s.status,
                  count: s.count,
                }))}
              />
            </div>

            {/* 콘텐츠 자산 */}
            <Card>
              <CardHeader className='pb-3'>
                <CardTitle className='text-sm font-medium'>
                  콘텐츠 자산
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className='grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5'>
                  <ContentStat
                    label='RAG 그룹'
                    value={summary.content.ragGroups}
                  />
                  <ContentStat
                    label='문서'
                    value={summary.content.ragDocuments}
                  />
                  <ContentStat
                    label='아티팩트'
                    value={summary.content.artifacts}
                  />
                  <ContentStat
                    label='API 키 (활성)'
                    value={summary.content.apiKeysActive}
                  />
                  <ContentStat
                    label='API 키 (만료)'
                    value={summary.content.apiKeysExpired}
                  />
                </div>
              </CardContent>
            </Card>
          </div>
        )}
      </Main>
    </>
  );
}

function ContentStat({ label, value }: { label: string; value: number }) {
  return (
    <div className='space-y-1'>
      <div className='text-2xl font-bold tabular-nums'>
        {value.toLocaleString()}
      </div>
      <p className='text-xs text-muted-foreground'>{label}</p>
    </div>
  );
}
