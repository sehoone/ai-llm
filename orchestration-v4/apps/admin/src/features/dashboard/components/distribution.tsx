import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

type Row = { label: string; count: number };

/** 라벨별 건수를 비율 막대로 보여주는 소형 분포 카드. */
export function DistributionCard({
  title,
  description,
  rows,
}: {
  title: string;
  description?: string;
  rows: Row[];
}) {
  const total = rows.reduce((sum, r) => sum + r.count, 0);
  return (
    <Card>
      <CardHeader className='pb-3'>
        <CardTitle className='text-sm font-medium'>{title}</CardTitle>
        {description ? (
          <CardDescription className='text-xs'>{description}</CardDescription>
        ) : null}
      </CardHeader>
      <CardContent className='space-y-3'>
        {rows.length === 0 ? (
          <p className='text-sm text-muted-foreground'>데이터 없음</p>
        ) : (
          rows.map((r) => {
            const pct = total > 0 ? Math.round((r.count / total) * 100) : 0;
            return (
              <div key={r.label} className='space-y-1'>
                <div className='flex items-center justify-between text-xs'>
                  <span className='truncate text-muted-foreground'>
                    {r.label}
                  </span>
                  <span className='font-medium tabular-nums'>{r.count}</span>
                </div>
                <div className='h-1.5 w-full overflow-hidden rounded-full bg-muted'>
                  <div
                    className='h-full rounded-full bg-primary'
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}
