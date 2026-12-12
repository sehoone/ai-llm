'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { TrendPoint } from '@/api/dashboard';

type Props = {
  data: TrendPoint[];
};

/** 일별 사용량 추이 — 대화·메시지 건수(최근 N일). */
export function Overview({ data }: Props) {
  const chartData = data.map((p) => ({
    // 축 라벨은 MM-DD 로 축약
    name: p.date.slice(5),
    sessions: p.sessions,
    messages: p.messages,
  }));

  return (
    <ResponsiveContainer width='100%' height={350}>
      <BarChart data={chartData}>
        <CartesianGrid strokeDasharray='3 3' vertical={false} opacity={0.2} />
        <XAxis
          dataKey='name'
          stroke='#888888'
          fontSize={12}
          tickLine={false}
          axisLine={false}
          interval='preserveStartEnd'
        />
        <YAxis
          stroke='#888888'
          fontSize={12}
          tickLine={false}
          axisLine={false}
          allowDecimals={false}
        />
        <Tooltip
          cursor={{ opacity: 0.1 }}
          contentStyle={{ fontSize: 12, borderRadius: 8 }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar
          dataKey='messages'
          name='메시지'
          fill='currentColor'
          radius={[4, 4, 0, 0]}
          className='fill-primary'
        />
        <Bar
          dataKey='sessions'
          name='대화'
          fill='currentColor'
          radius={[4, 4, 0, 0]}
          className='fill-muted-foreground/40'
        />
      </BarChart>
    </ResponsiveContainer>
  );
}
