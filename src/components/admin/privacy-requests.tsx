"use client";

import { CircleCheck, Download, MailX, Search, Trash2, TriangleAlert } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { type FormEvent, useId, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  downloadPersonRecords,
  erasePerson,
  lookUpPerson,
  type PrivacyError,
  unsubscribePerson,
} from "@/lib/admin/privacy-actions";
import type { PersonRecords } from "@/lib/privacy";

type Notice =
  { kind: "success"; message: string } | { kind: "error"; error: PrivacyError | "unknown" };

type Found = { reference: string; records: PersonRecords };

const saveFile = (filename: string, json: string) => {
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

const Section = ({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children?: React.ReactNode;
}) => (
  <section className="bg-card ring-foreground/10 rounded-xl p-5 ring-1">
    <h3 className="flex items-baseline justify-between gap-4 font-semibold">
      {title}
      <span className="text-muted-foreground text-sm font-normal tabular-nums">{count}</span>
    </h3>
    {count > 0 && children && <div className="mt-3 text-sm">{children}</div>}
  </section>
);

/**
 * Finds everything held about one email address, then answers the request: a copy for the person,
 * an immediate unsubscribe, or erasure. Every step is checked again on the server and written to
 * the audit log under a reference instead of the address.
 */
export const PrivacyRequests = () => {
  const t = useTranslations("Admin.privacy");
  const format = useFormatter();
  const inputId = useId();
  const confirmId = useId();
  const [email, setEmail] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [erasing, setErasing] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [isPending, startTransition] = useTransition();

  const run = (step: () => Promise<void>) => {
    setNotice(null);
    startTransition(async () => {
      try {
        await step();
      } catch {
        setNotice({ kind: "error", error: "unknown" });
      }
    });
  };

  const refresh = async (address: string) => {
    const result = await lookUpPerson(address);
    if (result.ok) setFound({ reference: result.reference, records: result.records });
    return result;
  };

  const search = (event: FormEvent) => {
    event.preventDefault();
    setFound(null);
    run(async () => {
      const result = await refresh(email);
      if (!result.ok) setNotice({ kind: "error", error: result.error });
    });
  };

  const download = () =>
    run(async () => {
      if (!found) return;
      const result = await downloadPersonRecords(found.records.email);
      if (!result.ok) return setNotice({ kind: "error", error: result.error });
      saveFile(result.filename, result.json);
      setNotice({ kind: "success", message: t("notices.downloaded") });
    });

  const unsubscribe = () =>
    run(async () => {
      if (!found) return;
      const result = await unsubscribePerson(found.records.email);
      if (!result.ok) return setNotice({ kind: "error", error: result.error });
      await refresh(found.records.email);
      setNotice({ kind: "success", message: t("notices.unsubscribed") });
    });

  const erase = () =>
    run(async () => {
      if (!found) return;
      const result = await erasePerson(found.records.email, confirmation);
      if (!result.ok) return setNotice({ kind: "error", error: result.error });
      setErasing(false);
      setConfirmation("");
      await refresh(found.records.email);
      setNotice({ kind: "success", message: t("notices.erased", { reference: found.reference }) });
    });

  const records = found?.records;
  const isEmpty =
    records &&
    records.donors.length + records.volunteers.length + records.messages.length === 0 &&
    !records.subscriber;
  const date = (value: Date) => format.dateTime(value, { dateStyle: "medium" });

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <form onSubmit={search} className="flex flex-col gap-2">
        <label htmlFor={inputId} className="text-sm font-medium">
          {t("emailLabel")}
        </label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Input
            id={inputId}
            type="email"
            autoComplete="off"
            spellCheck={false}
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="h-11 md:text-base"
          />
          <Button type="submit" size="touch" aria-disabled={isPending || undefined}>
            <Search aria-hidden="true" />
            {t("search")}
          </Button>
        </div>
        <p className="text-muted-foreground text-xs">{t("emailHint")}</p>
      </form>

      <div aria-live="polite" className="empty:hidden">
        {notice?.kind === "error" && (
          <p role="alert" className="text-destructive inline-flex items-center gap-2 text-sm">
            <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
            {t(`errors.${notice.error}`)}
          </p>
        )}
        {notice?.kind === "success" && (
          <p role="status" className="inline-flex items-center gap-2 text-sm">
            <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-emerald-600" />
            {notice.message}
          </p>
        )}
      </div>

      {records && found && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="text-xl font-semibold">
              {t("resultsHeading", { email: records.email })}
            </h2>
            <p className="text-muted-foreground text-sm">
              {t("reference", { reference: found.reference })}
            </p>
          </div>

          {isEmpty ? (
            <p className="text-muted-foreground">{t("nothingFound")}</p>
          ) : (
            <>
              <Section title={t("sections.donor")} count={records.donors.length}>
                <ul className="flex flex-col gap-1">
                  {records.donors.map((donor) => (
                    <li key={donor.id}>
                      {`${donor.firstName} ${donor.lastName}`.trim() || t("noName")} ·{" "}
                      {t("since", { date: date(donor.createdAt) })}
                    </li>
                  ))}
                </ul>
                <p className="text-muted-foreground mt-2">
                  {t("giftCount", { count: records.gifts.length })}
                  {records.hasActiveMonthlyGift && ` ${t("activeMonthly")}`}
                </p>
              </Section>
              <Section title={t("sections.volunteers")} count={records.volunteers.length}>
                <ul className="flex flex-col gap-1">
                  {records.volunteers.map((row) => (
                    <li key={row.id}>{t("signedUp", { date: date(row.createdAt) })}</li>
                  ))}
                </ul>
              </Section>
              <Section title={t("sections.messages")} count={records.messages.length}>
                <ul className="flex flex-col gap-1">
                  {records.messages.map((row) => (
                    <li key={row.id}>{t("sent", { date: date(row.createdAt) })}</li>
                  ))}
                </ul>
              </Section>
              <Section title={t("sections.newsletter")} count={records.subscriber ? 1 : 0}>
                {records.subscriber && <p>{t(`newsletterStatus.${records.subscriber.status}`)}</p>}
              </Section>

              <div className="flex flex-wrap gap-3">
                <Button type="button" size="touch" variant="outline" onClick={download}>
                  <Download aria-hidden="true" />
                  {t("download")}
                </Button>
                {records.subscriber && records.subscriber.status !== "unsubscribed" && (
                  <Button type="button" size="touch" variant="outline" onClick={unsubscribe}>
                    <MailX aria-hidden="true" />
                    {t("unsubscribe")}
                  </Button>
                )}
                <Button
                  type="button"
                  size="touch"
                  variant="destructive"
                  onClick={() => setErasing(true)}
                >
                  <Trash2 aria-hidden="true" />
                  {t("erase")}
                </Button>
              </div>
              <p className="text-muted-foreground text-xs">{t("stripeNote")}</p>
            </>
          )}
        </div>
      )}

      <Dialog open={erasing} onOpenChange={(open) => !open && setErasing(false)}>
        <DialogContent closeLabel={t("eraseDialog.close")} className="gap-5 p-5 sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold">{t("eraseDialog.title")}</DialogTitle>
            <DialogDescription>{t("eraseDialog.body")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <label htmlFor={confirmId} className="text-sm font-medium">
              {t("eraseDialog.confirmLabel", { email: records?.email ?? "" })}
            </label>
            <Input
              id={confirmId}
              type="email"
              autoComplete="off"
              spellCheck={false}
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              className="h-11 md:text-base"
            />
          </div>
          <DialogFooter className="-mx-5 -mb-5 p-5">
            <DialogClose render={<Button type="button" variant="outline" size="touch" />}>
              {t("eraseDialog.cancel")}
            </DialogClose>
            <Button
              type="button"
              size="touch"
              variant="destructive"
              aria-disabled={isPending || undefined}
              onClick={erase}
            >
              {t("eraseDialog.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
