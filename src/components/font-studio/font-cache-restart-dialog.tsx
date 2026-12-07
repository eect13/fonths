import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  closeFontCacheRestartPrompt,
  notifyFontCacheRestarted,
  subscribeFontCacheRestartPrompt,
  type FontCacheRestartRequest,
} from "@/lib/fonts/font-cache-prompt";
import { restartWindowsFontCache } from "@/lib/fonts/native-parse";
import { useFontStore } from "@/lib/fonts/store";

export function FontCacheRestartDialog() {
  const [req, setReq] = useState<FontCacheRestartRequest | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [neverAskAgain, setNeverAskAgain] = useState(false);

  useEffect(() => subscribeFontCacheRestartPrompt(setReq), []);

  const handleClose = () => {
    if (restarting) return;
    if (neverAskAgain) {
      useFontStore.getState().setDesktopPrefs({ neverPromptFontCacheRestart: true });
    }
    setNeverAskAgain(false);
    closeFontCacheRestartPrompt();
  };

  const handleAccept = async () => {
    if (restarting) return;
    setRestarting(true);
    try {
      const res = await restartWindowsFontCache();
      if (neverAskAgain) {
        useFontStore.getState().setDesktopPrefs({ neverPromptFontCacheRestart: true });
      }
      setNeverAskAgain(false);
      closeFontCacheRestartPrompt();
      if (!res) {
        toast.error("Windows Font Cache restart requires the desktop app.");
      } else if (res.restarted) {
        notifyFontCacheRestarted();
        toast.success(res.message, { id: "fm-fontcache-restart" });
      } else {
        toast.message(res.message, { id: "fm-fontcache-restart" });
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to restart Windows Font Cache.");
    } finally {
      setRestarting(false);
    }
  };

  const open = Boolean(req);
  const isManual = req?.context === "manual";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) handleClose();
      }}
    >
      <DialogContent className="max-w-md" data-testid="font-cache-restart-dialog">
        <DialogHeader>
          <DialogTitle>{req?.title ?? "Restart Windows Font Cache service?"}</DialogTitle>
          <DialogDescription>{req?.reason}</DialogDescription>
        </DialogHeader>

        <div className="space-y-2 text-xs text-muted-foreground">
          {req?.files?.length ? (
            <div className="rounded-md border border-border bg-secondary/40 p-2.5">
              <p className="font-medium text-foreground">
                Locked file{req.files.length === 1 ? "" : "s"} ({req.locked ?? req.files.length}):
              </p>
              <p className="mt-1 truncate font-mono" title={req.files.join(", ")}>
                {req.files.join(", ")}
              </p>
              {req.holders?.length ? (
                <p className="mt-1 text-[11px]">Holder: {req.holders.join(", ")}</p>
              ) : null}
            </div>
          ) : null}
          <p>
            <strong className="text-foreground">Purpose &amp; impact:</strong> Stops and restarts Windows{" "}
            <code className="font-mono">FontCache</code> so stale font handle locks release cleanly and newly added/removed fonts refresh across Explorer, Office, and Creative apps. UI text may redraw for ~1 second; your font files and{" "}
            <code className="font-mono">C:\Windows\Fonts</code> are never deleted.
          </p>
          {!isManual ? (
            <label className="flex cursor-pointer items-center gap-2 pt-1 text-foreground">
              <input
                type="checkbox"
                checked={neverAskAgain}
                onChange={(e) => setNeverAskAgain(e.target.checked)}
              />
              <span>Never ask to restart Windows Font Cache automatically</span>
            </label>
          ) : null}
        </div>

        <div className="fm-dialog-footer">
          <Button
            type="button"
            variant="ghost"
            disabled={restarting}
            data-testid="font-cache-restart-decline"
            onClick={handleClose}
          >
            Decline (Keep Running)
          </Button>
          <Button
            type="button"
            disabled={restarting}
            data-testid="font-cache-restart-accept"
            onClick={() => void handleAccept()}
          >
            <RefreshCw className={`size-3.5 mr-1 ${restarting ? "animate-spin" : ""}`} />
            {restarting ? "Restarting…" : "Restart Font Cache"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
