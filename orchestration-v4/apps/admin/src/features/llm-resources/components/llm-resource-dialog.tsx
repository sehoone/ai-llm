import { useEffect } from 'react';
import { type z } from 'zod';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { type LlmResource } from '@/api/llm-resources';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { type LLMResourceForm, llmResourceSchema } from '../data/schema';

interface LLMResourceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  resource?: LlmResource;
  onSubmit: (data: LLMResourceForm) => Promise<void>;
}

const DEFAULT_VALUES = {
  name: '',
  resourceType: 'chat' as const,
  modelName: '',
  provider: 'openai',
  apiBase: '',
  apiKey: '',
  deploymentName: '',
  apiVersion: '',
  region: '',
  priority: 0,
  weight: 1,
  isActive: true,
};

export function LLMResourceDialog({
  open,
  onOpenChange,
  resource,
  onSubmit,
}: LLMResourceDialogProps) {
  const form = useForm<
    z.input<typeof llmResourceSchema>,
    unknown,
    LLMResourceForm
  >({
    resolver: zodResolver(llmResourceSchema),
    defaultValues: DEFAULT_VALUES,
  });

  const provider = useWatch({ control: form.control, name: 'provider' });
  const isAzure = provider === 'azure';

  useEffect(() => {
    // 응답 행(LlmResource, apiKey 미포함)으로 폼 프리필 — 기본값과 병합해 누락 필드 채움.
    form.reset(
      resource
        ? ({ ...DEFAULT_VALUES, ...resource } as z.input<
            typeof llmResourceSchema
          >)
        : DEFAULT_VALUES
    );
  }, [resource, form, open]);

  const handleSubmit = async (data: LLMResourceForm) => {
    await onSubmit(data);
    form.reset();
    onOpenChange(false);
  };

  const getApiBasePlaceholder = (p: string) => {
    switch (p) {
      case 'azure':
        return 'https://{resource-name}.openai.azure.com/';
      case 'anthropic':
        return 'https://api.anthropic.com';
      case 'google':
        return 'https://generativelanguage.googleapis.com';
      case 'ollama':
        return 'http://localhost:11434';
      case 'openai':
      default:
        return 'https://api.openai.com/v1';
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[85vh] overflow-y-auto sm:max-w-[480px]'>
        <DialogHeader>
          <DialogTitle>
            {resource ? 'Edit Resource' : 'Add Resource'}
          </DialogTitle>
          <DialogDescription>
            {resource
              ? 'Make changes to your LLM resource here.'
              : 'Add a new LLM resource to your system.'}
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(handleSubmit)}
            className='space-y-4'
          >
            {/* Resource Type */}
            <FormField
              control={form.control}
              name='resourceType'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Resource Type</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder='Select type' />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value='chat'>Chat (LLM)</SelectItem>
                      <SelectItem value='embedding'>Embedding</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Provider */}
            <FormField
              control={form.control}
              name='provider'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Provider</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder='Select a provider' />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value='openai'>OpenAI</SelectItem>
                      <SelectItem value='azure'>
                        Azure OpenAI (AI Foundry)
                      </SelectItem>
                      <SelectItem value='anthropic'>
                        Anthropic (Claude)
                      </SelectItem>
                      <SelectItem value='google'>Google (Gemini)</SelectItem>
                      <SelectItem value='ollama'>Ollama (Local)</SelectItem>
                      <SelectItem value='other'>Other</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Name */}
            <FormField
              control={form.control}
              name='name'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Resource Name</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      placeholder={
                        isAzure ? 'e.g. azure-gpt4o-eastus' : 'e.g. my-openai'
                      }
                    />
                  </FormControl>
                  <FormDescription>관리용 식별자 (중복 허용)</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Model Name */}
            <FormField
              control={form.control}
              name='modelName'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    Model Name{' '}
                    <span className='font-normal text-muted-foreground'>
                      (호출 선택 키)
                    </span>
                  </FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      value={field.value || ''}
                      placeholder='e.g. gpt-4o'
                    />
                  </FormControl>
                  <FormDescription>
                    {isAzure
                      ? 'LLM 호출 시 사용할 논리명. 동일 모델의 멀티 리전 배포를 하나의 키로 묶습니다.'
                      : 'LLM 호출 시 사용할 논리적 모델명'}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* API Base */}
            <FormField
              control={form.control}
              name='apiBase'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    API Base URL{' '}
                    {isAzure && (
                      <span className='font-normal text-muted-foreground'>
                        (Target URL)
                      </span>
                    )}
                  </FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      placeholder={getApiBasePlaceholder(provider)}
                      autoComplete='off'
                    />
                  </FormControl>
                  {isAzure && (
                    <FormDescription>
                      Azure AI Foundry의 리전별 엔드포인트 URL
                    </FormDescription>
                  )}
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* API Key */}
            <FormField
              control={form.control}
              name='apiKey'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>API Key</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      value={field.value ?? ''}
                      type='password'
                      autoComplete='off'
                      placeholder={
                        resource ? '변경 시에만 입력 (비우면 기존 키 유지)' : ''
                      }
                    />
                  </FormControl>
                  {resource && (
                    <FormDescription>
                      보안상 기존 키는 표시되지 않습니다. 변경할 경우에만
                      입력하세요.
                    </FormDescription>
                  )}
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Azure-specific section */}
            {isAzure && (
              <div className='space-y-4 rounded-md border bg-muted/30 p-4'>
                <p className='text-sm font-medium text-muted-foreground'>
                  Azure AI Foundry 설정
                </p>

                <FormField
                  control={form.control}
                  name='deploymentName'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Deployment Name</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          value={field.value || ''}
                          placeholder='e.g. gpt4o-deployment'
                        />
                      </FormControl>
                      <FormDescription>
                        Azure 포털에서 설정한 배포명
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div className='grid grid-cols-2 gap-4'>
                  <FormField
                    control={form.control}
                    name='apiVersion'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>API Version</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            value={field.value || ''}
                            placeholder='e.g. 2024-08-01-preview'
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name='region'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Region</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            value={field.value || ''}
                            placeholder='e.g. eastus'
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              </div>
            )}

            {/* Non-Azure: deploymentName + region */}
            {!isAzure && (
              <div className='grid grid-cols-2 gap-4'>
                <FormField
                  control={form.control}
                  name='deploymentName'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Deployment Name</FormLabel>
                      <FormControl>
                        <Input {...field} value={field.value || ''} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name='region'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Region</FormLabel>
                      <FormControl>
                        <Input {...field} value={field.value || ''} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            )}

            {/* Priority + Weight */}
            <div className='grid grid-cols-2 gap-4'>
              <FormField
                control={form.control}
                name='priority'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Priority</FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        {...field}
                        value={field.value as number}
                      />
                    </FormControl>
                    <FormDescription>높을수록 먼저 시도</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='weight'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Weight</FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={1}
                        {...field}
                        value={field.value as number}
                      />
                    </FormControl>
                    <FormDescription>
                      동일 priority 내 분산 비율
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            {/* Is Active */}
            <FormField
              control={form.control}
              name='isActive'
              render={({ field }) => (
                <FormItem className='flex flex-row items-start space-y-0 space-x-3 rounded-md border p-4'>
                  <FormControl>
                    <Checkbox
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                  <div className='space-y-1 leading-none'>
                    <FormLabel>Active</FormLabel>
                  </div>
                </FormItem>
              )}
            />

            <Button type='submit' className='w-full'>
              Save
            </Button>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
