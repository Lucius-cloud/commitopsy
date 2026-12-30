export interface TestAddress {
  behavior: string;
  /** The endpoint's name. */
  name: string;
  /** As the API stores it, so an added one is recognized. */
  url: string;
  added: string;
}

/** Public pages with a known answer, for trying the product out. */
export const TEST_ADDRESSES: TestAddress[] = [
  {
    behavior: "Always healthy",
    name: "Healthy test",
    url: "https://example.com/",
    added: "Healthy test is being checked. Expect nothing. That’s the point."
  },
  {
    behavior: "Always fails",
    name: "Broken test",
    url: "https://httpbin.org/status/503",
    added: "Broken test is being checked. Its incident opens in about a minute."
  },
  {
    behavior: "Fails at random",
    name: "Flaky test",
    url: "https://httpbin.org/status/200,503",
    added: "Flaky test is being checked. You’ve worked with one of these."
  }
];
