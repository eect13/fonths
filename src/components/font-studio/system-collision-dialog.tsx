import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  resolveSystemFontCollisionChoice,
  subscribeSystemFontCollision,
  type SystemFontCollisionRequest,
} from "@/lib/fonts/system-collision";

export function SystemFontCollisionDialog() {
  const [req, setReq] = useState<SystemFontCollisionRequest | null>(null);
  useEffect(() => subscribeSystemFontCollision(setReq), []);

  const open = Boolean(req);
  const familyName = req?.font.family ?? "";
  const sourceLabel =
    req?.font.source === "google"
      ? "Google Fonts"
      : req?.font.originPath
        ? "Watched Folder"
        : "Local Library";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && req) resolveSystemFontCollisionChoice("cancel");
      }}
    >
      <DialogContent className="max-w-md" data-testid="system-collision-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-amber-500" />
            &ldquo;{familyName}&rdquo; is already a Windows System Font
          </DialogTitle>
          <DialogDescription>
            Windows protects built-in <code className="font-mono">C:\Windows\Fonts</code> families. Activating a duplicate {sourceLabel} copy alongside the OS face can shadow system UI text or cause mixed weights in Office, browsers, and Adobe apps.
          </DialogDescription>
        </DialogHeader>

        {req ? (
          <div className="space-y-1.5 rounded-md border border-border bg-secondary/40 p-2.5 text-xs">
            <div>
              <span className="font-semibold text-foreground">System copy:</span>{" "}
              <span className="text-muted-foreground">
                {req.systemMatch.fullName || req.systemMatch.family} (always active)
              </span>
            </div>
            <div>
              <span className="font-semibold text-foreground">Requested copy:</span>{" "}
              <span className="text-muted-foreground">
                {req.font.fullName || req.font.family} ({sourceLabel})
              </span>
            </div>
          </div>
        ) : null}

        <div className="fm-dialog-footer">
          <Button
            type="button"
            variant="outline"
            data-testid="system-collision-cancel"
            onClick={() => resolveSystemFontCollisionChoice("cancel")}
          >
            Cancel (Keep System Font)
          </Button>
          <Button
            type="button"
            variant="destructive"
            data-testid="system-collision-confirm"
            onClick={() => resolveSystemFontCollisionChoice("activate")}
          >
            Activate Anyway
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
