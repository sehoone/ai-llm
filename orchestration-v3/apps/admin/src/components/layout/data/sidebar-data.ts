import {
  Bot,
  LayoutDashboard,
  ListTodo,
  Settings,
  FileText,
  Zap,
  Command,
  Users,
  Key,
  Puzzle,
} from 'lucide-react'
import { type SidebarData } from '../types'

export const sidebarData: SidebarData = {
  user: {
    name: 'sehoon',
    email: 'sehoone@github.com',
    avatar: '',
  },
  teams: [
    {
      name: 'AI ADMIN',
      logo: Command,
      plan: 'Feature Preview Site',
    },
  ],
  navGroups: [
    {
      title: 'General',
      items: [
        {
          title: 'Dashboard',
          url: '/',
          icon: LayoutDashboard,
        },
        {
          title: 'Chatbot',
          items: [
            {
              title: 'My GPTs',
              url: '/gpts',
              icon: Bot,
            },

            {
              title: 'Chat History',
              url: '/chat-history',
              icon: ListTodo, // Using ListTodo as a placeholder icon
            },
          ]
        },
        {
          title: 'DataSource',
          items: [
            {
              title: 'RAG Documents',
              url: '/rag-documents',
              icon: FileText,
            }
          ]
        },
        {
          title: 'Workflows',
          url: '/workflows',
          icon: Zap,
        },
        {
          title: 'Plugins',
          url: '/plugins',
          icon: Puzzle,
        },
        {
          title: 'User Management',
          url: '/users',
          icon: Users,
        }
      ],
    },
    {
      title: 'Configuration',
      items: [
        {
          title: 'LLM Resources',
          url: '/llm-resources',
          icon: Settings,
        },
        {
          title: 'Auth Keys',
          url: '/api-keys',
          icon: Key,
        },
      ],
    },
  ],
}
