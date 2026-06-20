import { cn } from "@/lib/utils";
import { type ButtonHTMLAttributes, forwardRef } from "react";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "outline" | "ghost" | "destructive";
  size?:    "sm" | "md" | "lg";
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "md", ...props }, ref) => {
    return (
      <button
        ref={ref}
        className={cn(
          "inline-flex items-center justify-center rounded-md font-medium transition-colors",
          "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-gold/40",
          "disabled:pointer-events-none disabled:opacity-50",
          {
            default:     "bg-foreground text-background hover:bg-foreground/90",
            outline:     "border border-border bg-transparent hover:bg-background-subtle",
            ghost:       "hover:bg-background-subtle",
            destructive: "bg-destructive/10 text-destructive hover:bg-destructive/20",
          }[variant],
          { sm: "h-7 px-3 text-[12px]", md: "h-9 px-4 text-[13px]", lg: "h-10 px-6 text-sm" }[size],
          className
        )}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";
