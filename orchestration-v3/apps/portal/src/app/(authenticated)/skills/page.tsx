import { redirect } from 'next/navigation';

// 스킬 관리는 플러그인 화면의 "내 스킬" 탭으로 통합됐다(ADR-0024/0030 UX 통합).
// 기존 /skills 링크·북마크 호환을 위해 /plugins로 리다이렉트한다.
export default function SkillsPage() {
  redirect('/plugins');
}
