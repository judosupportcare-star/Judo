export function formatCustomerWelcomeMessage(name) {
  const customerName = typeof name === "string"
    ? name.replace(/\s+/g, " ").trim().slice(0, 120)
    : "";
  return customerName
    ? `Welcome to JUDO, ${customerName}!`
    : "Welcome to JUDO!";
}

export function initializeCustomerWelcomeMessage(element) {
  if (!element) {
    throw new Error("The JUDO welcome message could not be initialized.");
  }

  element.addEventListener("animationend", (event) => {
    if (event.target !== element) {
      return;
    }
    element.classList.remove("is-visible");
    element.hidden = true;
  });

  return (name) => {
    element.textContent = formatCustomerWelcomeMessage(name);
    element.hidden = false;
    element.classList.remove("is-visible");
    void element.offsetWidth;
    element.classList.add("is-visible");
  };
}
