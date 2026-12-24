import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { ApiError, describeError } from "../../api/client";
import type { Endpoint } from "../../api/contracts";
import { createEndpoint, updateEndpoint } from "../../api/queries";
import { Button } from "../../ui/button";
import { Field, focusFirstError, inputClass } from "../../ui/field";
import { duration } from "../../ui/time";
import {
  checkEndpointInput,
  describeUrlRefusal,
  intervalChoices,
  type EndpointInput
} from "./model";

/** Adds an endpoint, or edits the given one. */
export function EndpointForm({
  workspaceId,
  endpoint,
  existing = [],
  onSaved,
  onCancel
}: {
  workspaceId: string;
  endpoint?: Endpoint;
  /** Used to spot an address that is already checked. */
  existing?: Endpoint[];
  onSaved: (endpoint: Endpoint) => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(endpoint?.name ?? "");
  const [url, setUrl] = useState(endpoint?.url ?? "");
  const [interval, setInterval] = useState(endpoint?.intervalSeconds ?? 60);
  const [errors, setErrors] = useState<Partial<EndpointInput>>({});

  const save = useMutation({
    mutationFn: () =>
      endpoint
        ? updateEndpoint(workspaceId, endpoint.id, {
            name: name.trim(),
            intervalSeconds: interval
          })
        : createEndpoint(workspaceId, {
            name: name.trim(),
            url: url.trim(),
            intervalSeconds: interval
          }),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        queryKey: ["workspace", workspaceId, "endpoints"]
      });
      onSaved(saved);
    }
  });

  const refusal =
    save.error instanceof ApiError
      ? describeUrlRefusal(save.error.code)
      : undefined;
  const urlError = errors.url ?? refusal;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (save.isPending) return;

    const form = event.currentTarget;
    const found = checkEndpointInput({ name, url }, endpoint ? [] : existing);
    setErrors(found);

    if (Object.keys(found).length > 0) focusFirstError(form);
    else save.mutate(undefined, { onError: () => focusFirstError(form) });
  };

  return (
    <form noValidate onSubmit={submit} className="space-y-5">
      <Field label="Name" error={errors.name}>
        {(control) => (
          <input
            {...control}
            className={inputClass}
            value={name}
            maxLength={100}
            autoComplete="off"
            placeholder="Checkout API"
            onChange={(event) => {
              setName(event.target.value);
              setErrors(({ name: _, ...rest }) => rest);
            }}
          />
        )}
      </Field>

      {endpoint ? null : (
        <Field
          label="Address"
          hint="A public https:// page that answers with a 2xx status when the service is healthy."
          error={urlError}
        >
          {(control) => (
            <input
              {...control}
              className={inputClass}
              value={url}
              type="url"
              maxLength={2048}
              autoComplete="off"
              spellCheck={false}
              placeholder="https://example.com/health"
              onChange={(event) => {
                setUrl(event.target.value);
                setErrors(({ url: _, ...rest }) => rest);
                save.reset();
              }}
            />
          )}
        </Field>
      )}

      <Field
        label="Check every"
        hint="Two failed checks in a row open an incident."
      >
        {(control) => (
          <select
            {...control}
            className={inputClass}
            value={interval}
            onChange={(event) => setInterval(Number(event.target.value))}
          >
            {intervalChoices(endpoint?.intervalSeconds ?? 60).map((seconds) => (
              <option key={seconds} value={seconds}>
                {duration(seconds * 1000)}
              </option>
            ))}
          </select>
        )}
      </Field>

      {save.isError && !refusal ? (
        <p role="alert" className="text-fail">
          {describeError(save.error)}
        </p>
      ) : null}

      <div className="flex flex-wrap justify-end gap-3">
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" pending={save.isPending}>
          {save.isPending
            ? "Saving…"
            : endpoint
              ? "Save changes"
              : "Add endpoint"}
        </Button>
      </div>
    </form>
  );
}
