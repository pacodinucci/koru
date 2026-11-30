import { Body, Button, Container, Head, Html, Text } from "@react-email/components";

export function ManualUserEmail({ message, button }: { message: string; button?: { label: string; href: string } }) {
  return (
    <Html lang="es">
      <Head />
      <Body style={{ backgroundColor: "#f8fafc", fontFamily: "Arial, sans-serif" }}>
        <Container style={{ backgroundColor: "#ffffff", padding: "24px" }}>
          <Text style={{ fontSize: "18px", fontWeight: "bold" }}>Koru</Text>
          <Text style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: "1.6" }}>{message}</Text>
          {button ? <Button href={button.href} style={{ backgroundColor: "#3f6212", borderRadius: "8px", color: "#ffffff", padding: "12px 20px", textDecoration: "none" }}>{button.label}</Button> : null}
        </Container>
      </Body>
    </Html>
  );
}
