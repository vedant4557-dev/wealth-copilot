import { cn } from "@/lib/utils";

interface BadgeProps {
  children:  React.ReactNode;
  variant?:  "default" | "success" | "warning" | "destructive" | "muted";
  className?: string;
}

export function Badge({ children, variant = "default", className }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium",
        {
          default:     "bg-background-subtle text-foreground border border-border",
          success:     "bg-success/10 text-success",
          warning:     "bg-warning/10 text-warning",
          destructive: "bg-destructive/10 text-destructive",
          muted:       "bg-background-subtle text-muted-foreground",
        }[variant],
        className
      )}
    >
      {children}
    </span>
  );
}
