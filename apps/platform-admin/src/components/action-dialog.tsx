// Everything staff do goes through this dialog: what it does, what it needs, and for whatever
// touches a customer the reason, which the audit log keeps (PLT-003, PLT-004).
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Banner,
  Button,
  type ButtonProps,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Form,
  TextareaField,
  useToast,
} from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type JSX, type ReactNode, useState } from 'react';
import { type DefaultValues, type FieldValues, useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';
import type { z } from 'zod';

import { applyIssues, useDescribeError, useDescribeFailure } from '../errors.ts';

export interface ActionDialogProps<In extends FieldValues, Out> {
  /** The button that opens it, and the one that does it. */
  readonly label: string;
  readonly title: string;
  readonly description: string;
  readonly schema: z.ZodType<Out, In>;
  readonly defaults: DefaultValues<In>;
  readonly run: (values: Out) => Promise<unknown>;
  /** The fields before the reason. */
  readonly children?: ReactNode;
  /** Asks for the field `reason`. */
  readonly reasoned?: boolean;
  readonly tone?: 'primary' | 'danger';
  readonly variant?: ButtonProps['variant'];
}

export function ActionDialog<In extends FieldValues, Out>(
  props: ActionDialogProps<In, Out>,
): JSX.Element {
  const { label, tone = 'primary', variant = 'secondary' } = props;
  const t = useTranslations('dialog');
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant={tone === 'danger' ? 'danger-outline' : variant}>
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={t('close')}>
        <ActionForm
          {...props}
          onDone={() => {
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function ActionForm<In extends FieldValues, Out>({
  children,
  defaults,
  description,
  label,
  onDone,
  reasoned = false,
  run,
  schema,
  title,
  tone = 'primary',
}: ActionDialogProps<In, Out> & { readonly onDone: () => void }): JSX.Element {
  const t = useTranslations('dialog');
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeError = useDescribeError();
  const describeFailure = useDescribeFailure();
  const form = useForm<In, unknown, Out>({
    resolver: zodResolver(schema),
    defaultValues: defaults,
  });
  const action = useMutation({
    mutationFn: run,
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      toast({ title: t('done', { action: label }), tone: 'success' });
      onDone();
    },
    onError: (error) => {
      if (!applyIssues(error, form.setError, Object.keys(form.getValues()))) {
        form.setError('root', { message: describeFailure(error) });
      }
    },
  });
  const failure = form.formState.errors.root?.message;
  return (
    <Form
      form={form}
      describeError={describeError}
      onSubmit={(event) =>
        void form.handleSubmit((values) => {
          action.mutate(values);
        })(event)
      }
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      {failure === undefined ? null : <Banner tone="danger" title={failure} />}
      {children}
      {reasoned ? (
        <TextareaField
          name="reason"
          label={t('reason')}
          description={t('reasonHelp')}
          rows={2}
          required
        />
      ) : null}
      <DialogFooter>
        <Button variant="secondary" type="button" onClick={onDone}>
          {t('cancel')}
        </Button>
        <Button
          type="submit"
          variant={tone === 'danger' ? 'danger' : 'primary'}
          disabled={action.isPending}
        >
          {label}
        </Button>
      </DialogFooter>
    </Form>
  );
}
