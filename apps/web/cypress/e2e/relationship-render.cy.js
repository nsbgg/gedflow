import { checkRemovedRelationshipHighlight } from "../../layout-tests/relationship-render.browser";
import { LOCAL_HOST } from "./utils";

describe("relationship rendering", () => {
  it("removes highlights belonging to deleted relations after layout updates", () => {
    cy.visit(LOCAL_HOST);
    cy.document().then(document => checkRemovedRelationshipHighlight(document));
  });
});
